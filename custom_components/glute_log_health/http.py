"""Authenticated HTTP ingress for the app's private summary."""
from __future__ import annotations

import logging

from aiohttp import web
from homeassistant.components.http import HomeAssistantView

from .validation import MAX_BODY_BYTES, SummaryValidationError, validate_summary_bytes
from .exceptions import SummaryConflictError

_LOGGER = logging.getLogger(__name__)


class GluteLogSummaryView(HomeAssistantView):
    """Accept only bounded, authenticated version-1 summary POSTs."""

    url = "/api/glute_log_health/summary"
    name = "api:glute_log_health:summary"
    requires_auth = True

    def __init__(self, manager: SummaryManager) -> None:
        self.manager = manager

    async def post(self, request: web.Request) -> web.Response:
        if not self.manager.active:
            return web.json_response({"error": "receiver_not_configured"}, status=404)
        if request.content_type != "application/json":
            return web.json_response({"error": "content_type_must_be_json"}, status=415)
        if request.content_length is not None and request.content_length > MAX_BODY_BYTES:
            return web.json_response({"error": "body_too_large"}, status=413)
        try:
            body = await request.content.read(MAX_BODY_BYTES + 1)
            if len(body) > MAX_BODY_BYTES:
                return web.json_response({"error": "body_too_large"}, status=413)
            payload = validate_summary_bytes(body)
        except SummaryValidationError:
            return web.json_response({"error": "invalid_summary"}, status=400)

        try:
            result = await self.manager.async_accept(payload)
        except SummaryConflictError as err:
            return web.json_response({"error": str(err)}, status=409)
        except Exception:  # Storage failure must never be reported as a successful save.
            _LOGGER.exception("Failed to persist Glute Log summary")
            return web.json_response({"error": "storage_failed"}, status=500)
        return web.json_response({"status": result}, status=200)
