"""Sensors exposing the accepted Glute Log summary fields."""
from __future__ import annotations

from typing import TYPE_CHECKING, Any

from homeassistant.components.sensor import SensorEntity, SensorEntityDescription
from homeassistant.config_entries import ConfigEntry
from homeassistant.core import HomeAssistant
from homeassistant.helpers.entity_platform import AddEntitiesCallback

from .const import DOMAIN

if TYPE_CHECKING:
    from . import SummaryManager

SENSORS: tuple[SensorEntityDescription, ...] = (
    SensorEntityDescription(key="last_workout_date", name="Last Workout Date", icon="mdi:calendar-check"),
    SensorEntityDescription(key="last_workout_type", name="Last Workout Type", icon="mdi:weight-lifter"),
    SensorEntityDescription(key="workouts_this_week", name="Workouts This Week", icon="mdi:calendar-week"),
    SensorEntityDescription(key="workout_goal", name="Workout Goal", icon="mdi:target"),
    SensorEntityDescription(key="sleep_date", name="Sleep Date", icon="mdi:calendar-clock"),
    SensorEntityDescription(key="sleep_hours", name="Sleep Hours", icon="mdi:sleep", native_unit_of_measurement="h"),
    SensorEntityDescription(key="nutrition_date", name="Nutrition Date", icon="mdi:calendar"),
    SensorEntityDescription(key="calories", name="Calories", icon="mdi:fire", native_unit_of_measurement="kcal"),
    SensorEntityDescription(key="protein", name="Protein", icon="mdi:food-steak", native_unit_of_measurement="g"),
    SensorEntityDescription(key="github_publish_status", name="Check-in Publication Status", icon="mdi:cloud-sync"),
)


async def async_setup_entry(
    hass: HomeAssistant,
    entry: ConfigEntry,
    async_add_entities: AddEntitiesCallback,
) -> None:
    """Create one entity for each field, including nullable fields."""
    manager: SummaryManager = hass.data[DOMAIN]["manager"]
    async_add_entities(GluteLogSummarySensor(manager, entry, description) for description in SENSORS)


class GluteLogSummarySensor(SensorEntity):
    """One read-only sensor backed by the shared persisted summary."""

    _attr_has_entity_name = True

    def __init__(
        self,
        manager: SummaryManager,
        entry: ConfigEntry,
        description: SensorEntityDescription,
    ) -> None:
        self.manager = manager
        self.entity_description = description
        self._attr_unique_id = f"{entry.entry_id}_{description.key}"

    @property
    def native_value(self) -> str | int | float | None:
        if self.entity_description.key == "github_publish_status":
            return self.manager.publish_status
        summary: dict[str, Any] | None = self.manager.summary
        if summary is None:
            return None
        return summary["data"][self.entity_description.key]

    @property
    def extra_state_attributes(self) -> dict[str, str] | None:
        if self.entity_description.key == "github_publish_status":
            if self.manager.last_successful_sync is None:
                return None
            return {"last_successful_sync": self.manager.last_successful_sync}
        summary = self.manager.summary
        if summary is None:
            return None
        return {"updated_at": summary["updated_at"]}

    async def async_added_to_hass(self) -> None:
        await super().async_added_to_hass()
        self._remove_listener = self.manager.add_listener(self.async_write_ha_state)

    async def async_will_remove_from_hass(self) -> None:
        if hasattr(self, "_remove_listener"):
            self._remove_listener()
        await super().async_will_remove_from_hass()
