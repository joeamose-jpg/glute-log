"""Focused dependency-free tests for the authenticated OFF proxy."""
from __future__ import annotations

import asyncio
import importlib
import json
from pathlib import Path
import sys
import types
import unittest

ROOT = Path(__file__).parents[1]


def load_http_module():
    """Import the integration HTTP module against minimal Home Assistant stubs."""
    names = (
        "aiohttp", "aiohttp.web", "homeassistant", "homeassistant.components",
        "homeassistant.components.http", "homeassistant.helpers",
        "homeassistant.helpers.aiohttp_client", "custom_components",
        "custom_components.glute_log_health", "custom_components.glute_log_health.http",
        "custom_components.glute_log_health.validation", "custom_components.glute_log_health.exceptions",
    )
    saved = {name: sys.modules.pop(name, None) for name in names}

    aiohttp = types.ModuleType("aiohttp")
    web = types.ModuleType("aiohttp.web")
    class Response:
        def __init__(self, payload, status=200):
            self.payload, self.status = payload, status
    web.Request = type("Request", (), {})
    web.Response = Response
    web.json_response = lambda payload, status=200: Response(payload, status)
    aiohttp.web = web
    sys.modules["aiohttp"] = aiohttp
    sys.modules["aiohttp.web"] = web

    ha = types.ModuleType("homeassistant"); ha.__path__ = []
    components = types.ModuleType("homeassistant.components"); components.__path__ = []
    ha_http = types.ModuleType("homeassistant.components.http")
    ha_http.HomeAssistantView = type("HomeAssistantView", (), {})
    helpers = types.ModuleType("homeassistant.helpers"); helpers.__path__ = []
    client = types.ModuleType("homeassistant.helpers.aiohttp_client")
    client.async_get_clientsession = lambda hass: hass.session
    components.http = ha_http; helpers.aiohttp_client = client
    ha.components = components; ha.helpers = helpers
    sys.modules.update({
        "homeassistant": ha, "homeassistant.components": components,
        "homeassistant.components.http": ha_http, "homeassistant.helpers": helpers,
        "homeassistant.helpers.aiohttp_client": client,
    })

    custom = types.ModuleType("custom_components"); custom.__path__ = [str(ROOT / "custom_components")]
    package = types.ModuleType("custom_components.glute_log_health")
    package.__path__ = [str(ROOT / "custom_components" / "glute_log_health")]
    sys.modules["custom_components"] = custom
    sys.modules["custom_components.glute_log_health"] = package
    sys.path.insert(0, str(ROOT))
    try:
        return importlib.import_module("custom_components.glute_log_health.http"), saved
    except Exception:
        for name in list(sys.modules):
            if name.startswith("custom_components.glute_log_health") or name in names:
                sys.modules.pop(name, None)
        sys.modules.update({name: value for name, value in saved.items() if value is not None})
        raise


class OpenFoodFactsProxyTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.http, cls.saved = load_http_module()

    @classmethod
    def tearDownClass(cls):
        for name in list(sys.modules):
            if name.startswith("custom_components.glute_log_health") or name in cls.saved:
                sys.modules.pop(name, None)
        sys.modules.update({name: value for name, value in cls.saved.items() if value is not None})
        if str(ROOT) in sys.path:
            sys.path.remove(str(ROOT))

    def test_product_uses_declared_basis_and_units(self):
        product = self.http._off_product({
            "code": "5000159484695", "product_name": "Beans", "nutrition_data_per": "100g",
            "nutriments": {"energy-kj_100g": 418.4, "proteins_100g": "5", "fat_100g": -1},
        })
        self.assertAlmostEqual(product["kcal"], 100)
        self.assertEqual(product["protein"], 5)
        self.assertIsNone(product["fat"])
        self.assertIsNone(self.http._off_product({"code": "bad", "product_name": "ignore"}))

    def test_authenticated_query_is_sanitized_and_result_bounded(self):
        body = json.dumps({"hits": [
            {"code": "5000159484695", "product_name": "Beans", "nutrition_data_per": "100g", "nutriments": {}},
            {"code": "bad", "product_name": "Discard", "nutrition_data_per": "100g", "nutriments": {}},
        ]}).encode()
        class Content:
            async def read(self, size):
                nonlocal body
                chunk, body = body[:size], body[size:]
                return chunk
        class Upstream:
            status = 200; content_length = None; content = Content()
            async def __aenter__(self): return self
            async def __aexit__(self, *args): return False
        class Session:
            def post(self, url, **kwargs):
                self.url, self.kwargs = url, kwargs
                return Upstream()
        session = Session()
        original = self.http.async_get_clientsession
        self.http.async_get_clientsession = lambda hass: session
        try:
            view = self.http.OpenFoodFactsView(types.SimpleNamespace(active=True, hass=object()))
            self.assertTrue(view.requires_auth)
            class Request: query = {"search_terms": 'beans" OR countries:"en:us'}
            response = asyncio.run(view.get(Request()))
        finally:
            self.http.async_get_clientsession = original
        self.assertEqual(response.status, 200)
        self.assertEqual(len(response.payload["products"]), 1)
        self.assertEqual(session.url, self.http._OFF_SEARCH_URL)
        query = session.kwargs["json"]["q"]
        self.assertIn('countries:"en:united-kingdom"', query)
        self.assertNotIn('countries:"en:us', query)
        self.assertFalse(session.kwargs["allow_redirects"])
        self.assertEqual(session.kwargs["timeout"], self.http._OFF_TIMEOUT_SECONDS)

    def test_invalid_search_does_not_make_upstream_request(self):
        view = self.http.OpenFoodFactsView(types.SimpleNamespace(active=True, hass=object()))
        class Request: query = {"search_terms": "x"}
        self.assertEqual(asyncio.run(view.get(Request())).status, 400)

    def test_upstream_response_size_is_bounded(self):
        class Content:
            async def read(self, size): return b"x" * size
        response = types.SimpleNamespace(content_length=None, content=Content())
        with self.assertRaises(self.http._OffResponseTooLarge):
            asyncio.run(self.http._read_bounded_off_response(response))

    def test_timeout_covers_stalled_body_read(self):
        class Content:
            async def read(self, size):
                await asyncio.sleep(0.2)
                return b"{}"
        class Upstream:
            status = 200; content_length = None; content = Content()
            async def __aenter__(self): return self
            async def __aexit__(self, *args): return False
        class Session:
            def post(self, url, **kwargs): return Upstream()
        old_timeout = self.http._OFF_TIMEOUT_SECONDS
        old_get_session = self.http.async_get_clientsession
        self.http._OFF_TIMEOUT_SECONDS = 0.01
        self.http.async_get_clientsession = lambda hass: Session()
        try:
            view = self.http.OpenFoodFactsView(types.SimpleNamespace(active=True, hass=object()))
            class Request: query = {"search_terms": "beans"}
            response = asyncio.run(view.get(Request()))
        finally:
            self.http._OFF_TIMEOUT_SECONDS = old_timeout
            self.http.async_get_clientsession = old_get_session
        self.assertEqual(response.status, 502)
        self.assertEqual(response.payload, {"error": "food_service_unavailable"})


if __name__ == "__main__":
    unittest.main()
