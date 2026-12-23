"""Config flow for the local receiver and optional private GitHub publishing."""
from __future__ import annotations

import voluptuous as vol
from homeassistant import config_entries
from homeassistant.helpers import selector
from homeassistant.helpers.storage import Store

from .const import CONF_GITHUB_TOKEN, CONF_PUBLISH_ENABLED, DOMAIN
from .github import GitHubPublishError, async_validate_private_repository


class GluteLogHealthConfigFlow(config_entries.ConfigFlow, domain=DOMAIN):
    """One local receiver per Home Assistant installation."""

    VERSION = 1

    async def async_step_user(self, user_input=None):
        if self._async_current_entries():
            return self.async_abort(reason="already_configured")
        if user_input is not None:
            return self.async_create_entry(title="Glute Log Health Summary", data={})
        return self.async_show_form(step_id="user", data_schema=vol.Schema({}))

    @staticmethod
    def async_get_options_flow(config_entry):
        # Home Assistant provides the active entry on the flow after creation;
        # OptionsFlow.__init__ must not receive or assign it.
        return GluteLogHealthOptionsFlow()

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


class GluteLogHealthOptionsFlow(config_entries.OptionsFlow):
    """Explicit opt-in to publish the allow-listed summary to the fixed private repo."""

    async def async_step_init(self, user_input=None):
        current_token = self.config_entry.options.get(CONF_GITHUB_TOKEN, "")
        if user_input is not None:
            enabled = bool(user_input.get(CONF_PUBLISH_ENABLED))
            if not enabled:
                return self.async_create_entry(title="", data={})

            token = user_input.get(CONF_GITHUB_TOKEN, "").strip() or current_token
            if not token:
                return self._show_form(user_input, {"base": "invalid_auth"})
            try:
                await async_validate_private_repository(self.hass, token)
            except GitHubPublishError as err:
                reason = err.reason if err.reason in {
                    "invalid_auth", "repository_not_found", "repository_not_private", "cannot_connect"
                } else "cannot_connect"
                return self._show_form(user_input, {"base": reason})
            return self.async_create_entry(
                title="", data={CONF_GITHUB_TOKEN: token}
            )
        return self._show_form(
            {CONF_PUBLISH_ENABLED: bool(current_token), CONF_GITHUB_TOKEN: ""}, {}
        )

    def _show_form(self, user_input, errors):
        current_token = self.config_entry.options.get(CONF_GITHUB_TOKEN, "")
        schema = vol.Schema(
            {
                vol.Optional(CONF_PUBLISH_ENABLED, default=bool(user_input.get(CONF_PUBLISH_ENABLED))): bool,
                vol.Optional(CONF_GITHUB_TOKEN, default=""): selector.TextSelector(
                    selector.TextSelectorConfig(type=selector.TextSelectorType.PASSWORD)
                ),
            }
        )
        return self.async_show_form(
            step_id="init",
            data_schema=schema,
            errors=errors,
            description_placeholders={
                "repository": "joeamose-jpg/glute-log-checkins",
                "token_hint": "Leave blank to keep the saved token; turn publishing off to remove it.",
                "token_configured": "yes" if current_token else "no",
            },
        )
