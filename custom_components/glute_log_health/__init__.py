"""One-way, authenticated Glute Log summary receiver."""
from __future__ import annotations

import asyncio
from datetime import datetime
import logging
from typing import TYPE_CHECKING, Any, Callable

from homeassistant.config_entries import ConfigEntry
from homeassistant.core import HomeAssistant
from homeassistant.exceptions import ConfigEntryNotReady
from homeassistant.helpers.storage import Store

from .const import DOMAIN, PLATFORMS
from .exceptions import SummaryConflictError
from .validation import SummaryValidationError, validate_summary

if TYPE_CHECKING:
    from .http import GluteLogSummaryView

_LOGGER = logging.getLogger(__name__)


class SummaryManager:
    """Persist accepted data and publish changes to entities atomically."""

    def __init__(self, store: Store, stored: dict[str, Any] | None) -> None:
        self.store = store
        self.summary = stored
        self.active = False
        self.lock = asyncio.Lock()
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
                old_time = datetime.fromisoformat(current["updated_at"])
                new_time = datetime.fromisoformat(incoming["updated_at"])
                if new_time < old_time:
                    raise SummaryConflictError("stale_update")
                if new_time == old_time:
                    if incoming["data"] == current["data"]:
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
        try:
            stored = await store.async_load()
            if stored is not None:
                # Older persisted v1 summaries predate sleep_date; migrate them as unknown date.
                if (
                    isinstance(stored, dict)
                    and isinstance(stored.get("data"), dict)
                    and "sleep_date" not in stored["data"]
                ):
                    stored = {
                        **stored,
                        "data": {**stored["data"], "sleep_date": None},
                    }
                stored = validate_summary({"version": 1, **stored})
                stored = {key: stored[key] for key in ("source_id", "updated_at", "data")}
        except (SummaryValidationError, TypeError, KeyError) as err:
            _LOGGER.error("Stored summary is invalid; refusing to start receiver")
            raise ConfigEntryNotReady("Stored summary is invalid") from err
        domain_data["manager"] = SummaryManager(store, stored)
    manager: SummaryManager = domain_data["manager"]
    manager.active = False
    if not domain_data.get("view_registered"):
        from .http import GluteLogSummaryView

        hass.http.register_view(GluteLogSummaryView(domain_data["manager"]))
        domain_data["view_registered"] = True
    await hass.config_entries.async_forward_entry_setups(entry, PLATFORMS)
    manager.active = True
    return True


async def async_unload_entry(hass: HomeAssistant, entry: ConfigEntry) -> bool:
    """Unload sensor entities and deactivate the retained HTTP route."""
    manager: SummaryManager = hass.data[DOMAIN]["manager"]
    manager.active = False
    unloaded = await hass.config_entries.async_unload_platforms(entry, PLATFORMS)
    if not unloaded:
        manager.active = True
    return unloaded
