"""Authenticated HTTP endpoints for Glute Log."""
from __future__ import annotations

import asyncio
import json
import logging
import re
import time
import unicodedata
from typing import Any

from aiohttp import web
from homeassistant.components.http import HomeAssistantView
from homeassistant.helpers.aiohttp_client import async_get_clientsession

from .validation import MAX_BODY_BYTES, SummaryValidationError, validate_summary_bytes
from .exceptions import SummaryConflictError

_LOGGER = logging.getLogger(__name__)
_OFF_SEARCH_URL = "https://search.openfoodfacts.org/search"
_OFF_USER_AGENT = "GluteLog/1.0 (https://github.com/joeamose-jpg/glute-log)"
_OFF_MIN_INTERVAL_SECONDS = 7.0
_OFF_TIMEOUT_SECONDS = 8
_OFF_QUERY_MAX_LENGTH = 80
_OFF_RESULT_LIMIT = 10
_OFF_MAX_RESPONSE_BYTES = 512 * 1024
_OFF_FIELDS = ["code", "product_name", "product_name_en", "brands", "nutriments", "nutrition_data_per"]


class _OffResponseTooLarge(ValueError):
    """Raised before parsing an upstream body above the configured byte ceiling."""


async def _read_bounded_off_response(response: Any) -> bytes:
    """Read only a bounded body using aiohttp's long-supported StreamReader.read()."""
    content_length = getattr(response, "content_length", None)
    if content_length is not None and content_length > _OFF_MAX_RESPONSE_BYTES:
        raise _OffResponseTooLarge("upstream_body_too_large")
    content = getattr(response, "content", None)
    if content is None or not callable(getattr(content, "read", None)):
        raise ValueError("upstream_body_unavailable")
    body = bytearray()
    while True:
        chunk = await content.read(min(16384, _OFF_MAX_RESPONSE_BYTES + 1 - len(body)))
        if not chunk:
            break
        body.extend(chunk)
        if len(body) > _OFF_MAX_RESPONSE_BYTES:
            raise _OffResponseTooLarge("upstream_body_too_large")
    return bytes(body)


def _off_number(value: Any) -> float | None:
    """Accept real numeric values and numeric strings; preserve zero, reject unknowns."""
    if isinstance(value, bool) or value is None or value == "":
        return None
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None
    return number if number >= 0 and number < float("inf") else None


def _off_product(product: Any) -> dict[str, Any] | None:
    """Reduce one Search-a-licious hit using its declared nutrition basis."""
    if not isinstance(product, dict):
        return None
    code = str(product.get("code") or "").strip()
    if not re.fullmatch(r"\d{8,14}", code):
        return None
    name = str(product.get("product_name") or product.get("product_name_en") or "").strip()
    if not name:
        return None
    raw_brands = product.get("brands")
    if isinstance(raw_brands, list):
        brands = ", ".join(str(value).strip() for value in raw_brands if isinstance(value, str) and value.strip())
    else:
        brands = str(raw_brands or "").strip()
    nutrients = product.get("nutriments")
    nutrients = nutrients if isinstance(nutrients, dict) else {}
    basis = str(product.get("nutrition_data_per") or "").strip().lower()
    if basis not in {"100g", "100ml"}:
        return None

    def nutrient(*names: str) -> float | None:
        """Read only the nutrient key matching OFF's declared denominator."""
        suffix = "_" + basis
        for name in names:
            value = _off_number(nutrients.get(name + suffix))
            if value is not None:
                return value
        return None

    kcal = nutrient("energy-kcal")
    if kcal is None:
        # Convert only a field explicitly labelled kJ, never a generic energy number.
        energy_kj = nutrient("energy-kj")
        if energy_kj is not None:
            kcal = energy_kj / 4.184
    return {
        "code": code,
        "name": name[:160],
        "brand": brands[:120],
        "kcal": kcal,
        "protein": nutrient("proteins"),
        "carbs": nutrient("carbohydrates"),
        "fat": nutrient("fat"),
        "basis": basis,
        "source": "Open Food Facts",
        "url": f"https://world.openfoodfacts.org/product/{code}",
    }


async def _fetch_off_payload(session: Any, search_payload: dict[str, Any]) -> Any:
    """Fetch and decode one OFF response; caller bounds the whole operation with wait_for."""
    async with session.post(
        _OFF_SEARCH_URL,
        json=search_payload,
        headers={"User-Agent": _OFF_USER_AGENT, "Accept": "application/json"},
        allow_redirects=False,
        timeout=_OFF_TIMEOUT_SECONDS,
    ) as response:
        if response.status != 200:
            raise ValueError("food_service_unavailable")
        raw_body = await _read_bounded_off_response(response)
        return json.loads(raw_body.decode("utf-8"))


class OpenFoodFactsView(HomeAssistantView):
    """Authenticated, bounded full-text OFF search proxy; never accepts a target URL."""

    url = "/api/glute_log_health/openfoodfacts"
    name = "api:glute_log_health:openfoodfacts"
    requires_auth = True

    def __init__(self, manager: SummaryManager) -> None:
        self.manager = manager
        self._search_lock = asyncio.Lock()
        self._last_search_at = 0.0

    @staticmethod
    def _safe_query_terms(raw_query: str) -> str:
        """Accept ordinary words only, never caller-provided Lucene query syntax."""
        normalized = unicodedata.normalize("NFKC", raw_query)
        # Cap terms after Unicode normalization too, which can expand a single source character.
        tokens = [token[:40] for token in re.findall(r"[^\W_]+", normalized, flags=re.UNICODE) if len(token) > 1]
        return " ".join(tokens[:10])

    async def get(self, request: web.Request) -> web.Response:
        if not self.manager.active:
            return web.json_response({"error": "receiver_not_configured"}, status=404)
        raw_query = request.query.get("search_terms", "").strip()
        if len(raw_query) < 2 or len(raw_query) > _OFF_QUERY_MAX_LENGTH or any(ord(ch) < 32 for ch in raw_query):
            return web.json_response({"error": "invalid_search_terms"}, status=400)
        terms = self._safe_query_terms(raw_query)
        if len(terms) < 2:
            return web.json_response({"error": "invalid_search_terms"}, status=400)
        # User text is reduced to word tokens; this filter is fixed and server-owned.
        quoted_terms = [f'"{term}"' for term in terms.split()]
        query = " AND ".join(quoted_terms) + ' AND countries:"en:united-kingdom"'

        # One shared lock/counter for this HA instance, so concurrent browser clients
        # cannot exceed OFF's per-IP search budget through this proxy.
        async with self._search_lock:
            now = time.monotonic()
            if now - self._last_search_at < _OFF_MIN_INTERVAL_SECONDS:
                retry_after = max(1, int(_OFF_MIN_INTERVAL_SECONDS - (now - self._last_search_at) + 0.999))
                return web.json_response({"error": "rate_limited", "retry_after": retry_after}, status=429)
            self._last_search_at = now

        search_payload = {
            "q": query,
            "langs": ["en"],
            "page": 1,
            "page_size": _OFF_RESULT_LIMIT,
            "fields": _OFF_FIELDS,
        }
        try:
            session = async_get_clientsession(self.manager.hass)
            # wait_for covers connection, headers, bounded body read, and JSON decode;
            # unlike a session timeout alone, it also bounds a stalled response stream.
            payload = await asyncio.wait_for(
                _fetch_off_payload(session, search_payload),
                timeout=_OFF_TIMEOUT_SECONDS,
            )
        except Exception:
            # Query text and upstream response content are deliberately not logged.
            return web.json_response({"error": "food_service_unavailable"}, status=502)

        if not isinstance(payload, dict) or not isinstance(payload.get("hits"), list):
            return web.json_response({"error": "food_service_unavailable"}, status=502)
        products = []
        for raw_product in payload["hits"][:_OFF_RESULT_LIMIT]:
            product = _off_product(raw_product)
            if product is not None:
                products.append(product)
        return web.json_response({"products": products})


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
