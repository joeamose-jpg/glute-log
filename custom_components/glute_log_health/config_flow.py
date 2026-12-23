"""Config flow for explicit opt-in to the local summary receiver."""
from __future__ import annotations

import voluptuous as vol
from homeassistant import config_entries
from homeassistant.helpers.storage import Store

from .const import DOMAIN


class GluteLogHealthConfigFlow(config_entries.ConfigFlow, domain=DOMAIN):
    """One local receiver per Home Assistant installation."""

    VERSION = 1

    async def async_step_user(self, user_input=None):
        if self._async_current_entries():
            return self.async_abort(reason="already_configured")
        if user_input is not None:
            return self.async_create_entry(title="Glute Log Health Summary", data={})
        return self.async_show_form(step_id="user", data_schema=vol.Schema({}))

    async def async_step_reconfigure(self, user_input=None):
        """Explicitly release the previous device owner and clear its snapshot."""
        self._get_reconfigure_entry()
        if user_input is None:
            return self.async_show_form(step_id="reconfigure", data_schema=vol.Schema({}))

        manager = self.hass.data.get(DOMAIN, {}).get("manager")
        if manager is None:
            await Store(self.hass, 1, f"{DOMAIN}.summary").async_remove()
        else:
            await manager.async_release_source()
        return self.async_abort(reason="source_released")
