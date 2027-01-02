"""One-way, authenticated Glute Log summary receiver."""
from __future__ import annotations

import asyncio
from datetime import datetime, timezone
import logging
from typing import TYPE_CHECKING, Any, Callable

from homeassistant.config_entries import ConfigEntry
from homeassistant.core import HomeAssistant
from homeassistant.exceptions import ConfigEntryNotReady
from homeassistant.helpers.storage import Store

from .const import CONF_GITHUB_TOKEN, DOMAIN, PLATFORMS
from .exceptions import SummaryConflictError
from .validation import SummaryValidationError, validate_summary

if TYPE_CHECKING:
    from .http import GluteLogSummaryView

_LOGGER = logging.getLogger(__name__)


class SummaryManager:
    """Persist accepted data and publish changes to entities atomically."""

    def __init__(
        self,
        store: Store,
        stored: dict[str, Any] | None,
        hass: HomeAssistant | None = None,
        publish_store: Store | None = None,
        publish_status: dict[str, Any] | None = None,
    ) -> None:
        self.store = store
        self.summary = stored
        self.hass = hass
        self.publish_store = publish_store
        self.publisher = None
        self.publish_status = "disabled"
        self.last_successful_sync = None
        if isinstance(publish_status, dict):
            value = publish_status.get("last_successful_sync")
            if isinstance(value, str):
                try:
                    datetime.fromisoformat(value)
                    self.last_successful_sync = value
                except ValueError:
                    pass
        self.active = False
        self.lock = asyncio.Lock()
        self._publish_lock = asyncio.Lock()
        self._listeners: set[Callable[[], None]] = set()

    def add_listener(self, listener: Callable[[], None]) -> Callable[[], None]:
        self._listeners.add(listener)
        return lambda: self._listeners.discard(listener)

    def _notify_listeners(self) -> None:
        for listener in tuple(self._listeners):
            try:
                listener()
            except Exception:
                _LOGGER.exception("Failed to notify Glute Log sensor")

    def configure_publisher(self, publisher: Any | None) -> None:
        """Attach the explicitly configured publisher without exposing its credential."""
        self.publisher = publisher
        self.publish_status = (
            "pending" if publisher is not None and self.summary is not None
            else "waiting" if publisher is not None
            else "disabled"
        )
        self._notify_listeners()

    def schedule_publish(self) -> None:
        """Run publication in the background; GitHub availability cannot undo a local save."""
        if self.active and self.publisher is not None and self.summary is not None and self.hass is not None:
            self.hass.async_create_task(self.async_publish_latest())

    async def async_publish_latest(self) -> None:
        """Publish current state with bounded retry and generic, non-sensitive status."""
        if self.publisher is None or self.summary is None:
            return
        async with self._publish_lock:
            for delay in (0, 2, 10):
                if delay:
                    await asyncio.sleep(delay)
                latest = self.summary
                if latest is None or self.publisher is None:
                    return
                self.publish_status = "pending"
                self._notify_listeners()
                published_at = datetime.now(timezone.utc).isoformat()
                try:
                    await self.publisher.async_publish(latest, published_at)
                except Exception:
                    self.publish_status = "failed"
                    _LOGGER.warning("Glute Log check-in publication failed")
                    self._notify_listeners()
                    continue
                self.publish_status = "synced"
                self.last_successful_sync = published_at
                if self.publish_store is not None:
                    try:
                        await self.publish_store.async_save({"last_successful_sync": published_at})
                    except Exception:
                        _LOGGER.warning("Could not persist Glute Log publication status")
                self._notify_listeners()
                return

    async def async_release_source(self) -> None:
        """Explicitly clear the persisted snapshot and release its device owner."""
        async with self.lock:
            await self.store.async_remove()
            self.summary = None
            self._notify_listeners()

    async def async_accept(self, incoming: dict[str, Any]) -> str:
        """Save valid data, returning 'saved' or 'duplicate'; raise conflict as ValueError."""
        async with self.lock:
            current = self.summary
            if current is not None:
                if incoming["source_id"] != current["source_id"]:
                    raise SummaryConflictError("source_conflict")
                # Older senders are full snapshots; never let one erase fields
                # introduced by a newer accepted schema, even with a newer timestamp.
                def schema_level(summary: dict[str, Any]) -> int:
                    data = summary["data"]
                    return 3 if "full_health" in data else 2 if "food_log" in data else 1
                if schema_level(incoming) < schema_level(current):
                    raise SummaryConflictError("schema_downgrade")
                old_time = datetime.fromisoformat(current["updated_at"])
                new_time = datetime.fromisoformat(incoming["updated_at"])
                if new_time < old_time:
                    raise SummaryConflictError("stale_update")
                if new_time == old_time:
                    if incoming["data"] == current["data"]:
                        self.schedule_publish()
                        return "duplicate"
                    raise SummaryConflictError("stale_update")

            saved = {
                "source_id": incoming["source_id"],
                "updated_at": incoming["updated_at"],
                "data": incoming["data"],
            }
            await self.store.async_save(saved)
            self.summary = saved
            self._notify_listeners()
            self.schedule_publish()
            return "saved"


async def async_setup(hass: HomeAssistant, config: dict[str, Any]) -> bool:
    """Set up the domain namespace."""
    hass.data.setdefault(DOMAIN, {})
    return True


async def async_setup_entry(hass: HomeAssistant, entry: ConfigEntry) -> bool:
    """Load durable state, install the single endpoint and entities."""
    domain_data = hass.data.setdefault(DOMAIN, {})
    if "manager" not in domain_data:
        store = Store(hass, 1, f"{DOMAIN}.summary")
        publish_store = Store(hass, 1, f"{DOMAIN}.github_status")
        try:
            stored = await store.async_load()
            if stored is not None:
                if not isinstance(stored, dict):
                    raise SummaryValidationError("Stored summary is invalid")
                # Older persisted v1 summaries predate sleep_date; migrate them as unknown date.
                if (
                    isinstance(stored.get("data"), dict)
                    and "sleep_date" not in stored["data"]
                ):
                    stored = {
                        **stored,
                        "data": {**stored["data"], "sleep_date": None},
                    }
                stored_data = stored.get("data")
                stored_version = (3 if isinstance(stored_data, dict) and "full_health" in stored_data else
                                  2 if isinstance(stored_data, dict) and "food_log" in stored_data else 1)
                if set(stored) != {"source_id", "updated_at", "data"}:
                    raise SummaryValidationError("Stored summary is invalid")
                stored = validate_summary({
                    "version": stored_version,
                    "source_id": stored["source_id"],
                    "updated_at": stored["updated_at"],
                    "data": stored["data"],
                })
                stored = {key: stored[key] for key in ("source_id", "updated_at", "data")}
        except (SummaryValidationError, TypeError, KeyError) as err:
            _LOGGER.error("Stored summary is invalid; refusing to start receiver")
            raise ConfigEntryNotReady("Stored summary is invalid") from err
        try:
            publish_status = await publish_store.async_load()
        except Exception:
            publish_status = None
        domain_data["manager"] = SummaryManager(store, stored, hass, publish_store, publish_status)

    manager: SummaryManager = domain_data["manager"]
    manager.active = False
    from .github import GitHubSummaryPublisher

    token = entry.options.get(CONF_GITHUB_TOKEN)
    manager.configure_publisher(
        GitHubSummaryPublisher(hass, token) if isinstance(token, str) and token else None
    )
    entry.async_on_unload(entry.add_update_listener(async_update_listener))

    if not domain_data.get("view_registered"):
        from .http import GluteLogSummaryView, OpenFoodFactsView

        hass.http.register_view(GluteLogSummaryView(domain_data["manager"]))
        hass.http.register_view(OpenFoodFactsView(domain_data["manager"]))
        domain_data["view_registered"] = True
    await hass.config_entries.async_forward_entry_setups(entry, PLATFORMS)
    manager.active = True
    manager.schedule_publish()
    return True


async def async_update_listener(hass: HomeAssistant, entry: ConfigEntry) -> None:
    """Reload when publishing settings change so the credential can be replaced or removed."""
    await hass.config_entries.async_reload(entry.entry_id)


async def async_unload_entry(hass: HomeAssistant, entry: ConfigEntry) -> bool:
    """Unload sensor entities and deactivate the retained HTTP route."""
    manager: SummaryManager = hass.data[DOMAIN]["manager"]
    manager.active = False
    unloaded = await hass.config_entries.async_unload_platforms(entry, PLATFORMS)
    if not unloaded:
        manager.active = True
    return unloaded
