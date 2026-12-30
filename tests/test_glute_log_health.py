"""Dependency-free contract tests for the Glute Log summary validator."""
from __future__ import annotations

import importlib.util
import json
from pathlib import Path
import unittest

VALIDATION_PATH = Path(__file__).parents[1] / "custom_components" / "glute_log_health" / "validation.py"
_spec = importlib.util.spec_from_file_location("glute_log_health_validation", VALIDATION_PATH)
assert _spec is not None and _spec.loader is not None
validation = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(validation)


def valid_payload() -> dict:
    return {
        "version": 1,
        "source_id": "device-id-abc",
        "updated_at": "2026-12-23T15:20:00Z",
        "data": {
            "last_workout_date": "2026-12-22",
            "last_workout_type": "A",
            "workouts_this_week": 1,
            "workout_goal": 2,
            "sleep_date": "2026-12-22",
            "sleep_hours": 7.5,
            "nutrition_date": "2026-12-23",
            "calories": 1800,
            "protein": 120.5,
        },
    }


class SummaryValidationTests(unittest.TestCase):
    def test_accepts_exact_schema_and_normalizes_utc_timestamp(self):
        result = validation.validate_summary(valid_payload())
        self.assertEqual(result["updated_at"], "2026-12-23T15:20:00+00:00")
        self.assertEqual(result["data"]["workouts_this_week"], 1)

    def test_accepts_nullable_fields(self):
        payload = valid_payload()
        for field in ("last_workout_date", "last_workout_type", "sleep_date", "sleep_hours", "nutrition_date", "calories", "protein"):
            payload["data"][field] = None
        self.assertIsNone(validation.validate_summary(payload)["data"]["sleep_hours"])

    def test_rejects_unknown_fields_and_wrong_versions(self):
        payload = valid_payload()
        payload["unexpected"] = "value"
        with self.assertRaises(validation.SummaryValidationError):
            validation.validate_summary(payload)
        payload = valid_payload()
        payload["version"] = 2
        with self.assertRaises(validation.SummaryValidationError):
            validation.validate_summary(payload)

    def test_rejects_invalid_dates_types_and_timezone_free_timestamp(self):
        variants = []
        payload = valid_payload()
        payload["data"]["last_workout_date"] = "2026-02-30"
        variants.append(payload)
        payload = valid_payload()
        payload["data"]["workouts_this_week"] = True
        variants.append(payload)
        payload = valid_payload()
        payload["data"]["sleep_date"] = "2026-02-30"
        variants.append(payload)
        payload = valid_payload()
        payload["updated_at"] = "2026-12-23T15:20:00"
        variants.append(payload)
        for candidate in variants:
            with self.subTest(candidate=candidate):
                with self.assertRaises(validation.SummaryValidationError):
                    validation.validate_summary(candidate)

    def test_rejects_negative_or_nonfinite_measurements(self):
        for invalid in (-1, float("nan"), float("inf"), True):
            payload = valid_payload()
            payload["data"]["calories"] = invalid
            with self.subTest(invalid=invalid):
                with self.assertRaises(validation.SummaryValidationError):
                    validation.validate_summary(payload)

    def test_rejects_oversized_body_and_duplicate_json_keys(self):
        with self.assertRaises(validation.SummaryValidationError):
            validation.validate_summary_bytes(b" " * (validation.MAX_BODY_BYTES + 1))
        with self.assertRaises(validation.SummaryValidationError):
            validation.validate_summary_bytes(b'{"version":1,"version":1}')

    def test_rejects_unknown_data_fields(self):
        payload = valid_payload()
        payload["data"]["private_note"] = "not supported"
        with self.assertRaises(validation.SummaryValidationError):
            validation.validate_summary(payload)


if __name__ == "__main__":
    unittest.main()


class IntegrationImportTests(unittest.TestCase):
    """Exercise package and endpoint imports without installing Home Assistant."""

    @classmethod
    def setUpClass(cls):
        import importlib
        import sys
        import types

        cls.root = str(Path(__file__).parents[1])
        sys.path.insert(0, cls.root)
        cls.saved_modules = {}
        names = (
            "aiohttp", "aiohttp.web", "homeassistant", "homeassistant.config_entries",
            "homeassistant.core", "homeassistant.exceptions", "homeassistant.helpers",
            "homeassistant.helpers.storage", "homeassistant.helpers.aiohttp_client", "homeassistant.components",
            "homeassistant.components.http", "custom_components",
            "custom_components.glute_log_health", "custom_components.glute_log_health.http",
        )
        for name in names:
            cls.saved_modules[name] = sys.modules.pop(name, None)

        def module(name, package=False):
            result = types.ModuleType(name)
            if package:
                result.__path__ = []
            sys.modules[name] = result
            return result

        aiohttp = module("aiohttp", package=True)
        web = module("aiohttp.web")
        class Response:
            def __init__(self, payload, status):
                self.payload, self.status = payload, status
        web.Request = type("Request", (), {})
        web.Response = Response
        web.json_response = lambda payload, status=200: Response(payload, status)
        aiohttp.web = web

        ha = module("homeassistant", package=True)
        configs = module("homeassistant.config_entries")
        configs.ConfigEntry = type("ConfigEntry", (), {})
        core = module("homeassistant.core")
        core.HomeAssistant = type("HomeAssistant", (), {})
        errors = module("homeassistant.exceptions")
        errors.ConfigEntryNotReady = type("ConfigEntryNotReady", (Exception,), {})
        helpers = module("homeassistant.helpers", package=True)
        storage = module("homeassistant.helpers.storage")
        storage.Store = type("Store", (), {})
        aiohttp_client = module("homeassistant.helpers.aiohttp_client")
        aiohttp_client.async_get_clientsession = lambda hass: hass.session
        components = module("homeassistant.components", package=True)
        ha_http = module("homeassistant.components.http")
        ha_http.HomeAssistantView = type("HomeAssistantView", (), {})
        ha.config_entries, ha.core, ha.exceptions, ha.helpers, ha.components = configs, core, errors, helpers, components
        helpers.storage = storage
        helpers.aiohttp_client = aiohttp_client
        components.http = ha_http
        cls.integration = importlib.import_module("custom_components.glute_log_health")
        cls.http = importlib.import_module("custom_components.glute_log_health.http")
        cls.github = importlib.import_module("custom_components.glute_log_health.github")

    @classmethod
    def tearDownClass(cls):
        import sys
        for name in list(sys.modules):
            if name == "custom_components.glute_log_health" or name.startswith("custom_components.glute_log_health."):
                sys.modules.pop(name, None)
        for name, previous in cls.saved_modules.items():
            if previous is not None:
                sys.modules[name] = previous
        if cls.root in sys.path:
            sys.path.remove(cls.root)

    def test_package_and_http_import_without_circular_import(self):
        self.assertTrue(hasattr(self.integration, "SummaryManager"))
        self.assertTrue(hasattr(self.http, "GluteLogSummaryView"))
        self.assertTrue(self.http.GluteLogSummaryView.requires_auth)

    def test_authenticated_view_accepts_summary_via_http_handler(self):
        import asyncio
        import json

        payload = valid_payload()
        received = []
        class Manager:
            active = True
            async def async_accept(self, summary):
                received.append(summary)
                return "saved"
        class Content:
            async def read(self, size):
                return json.dumps(payload).encode()
        class Request:
            content_type = "application/json"
            content_length = len(json.dumps(payload).encode())
            content = Content()

        response = asyncio.run(self.http.GluteLogSummaryView(Manager()).post(Request()))
        self.assertEqual(response.status, 200)
        self.assertEqual(response.payload, {"status": "saved"})
        self.assertEqual(received[0]["data"]["sleep_date"], "2026-12-22")

    def test_github_publish_writes_only_allowlisted_summary_to_fixed_private_file(self):
        import asyncio
        import base64
        import json
        import types

        class Response:
            def __init__(self, status, payload=None):
                self.status, self.payload = status, payload
            async def __aenter__(self):
                return self
            async def __aexit__(self, *args):
                return False
            async def json(self):
                return self.payload

        class Session:
            def __init__(self):
                self.responses = [
                    Response(200, {"private": True}),
                    Response(200, {"sha": "old-sha"}),
                    Response(200, {}),
                ]
                self.calls = []
            def get(self, url, **kwargs):
                self.calls.append(("GET", url, kwargs))
                return self.responses.pop(0)
            def put(self, url, **kwargs):
                self.calls.append(("PUT", url, kwargs))
                return self.responses.pop(0)

        session = Session()
        publisher = self.github.GitHubSummaryPublisher(types.SimpleNamespace(session=session), "secret-token")
        summary = validation.validate_summary(valid_payload())
        asyncio.run(publisher.async_publish(summary, "2026-12-23T15:30:00+00:00"))

        self.assertEqual([call[0] for call in session.calls], ["GET", "GET", "PUT"])
        self.assertTrue(all(call[1].startswith("https://api.github.com/") for call in session.calls))
        self.assertTrue(all(call[2]["allow_redirects"] is False for call in session.calls))
        self.assertTrue(all(call[2]["headers"]["Authorization"] == "Bearer secret-token" for call in session.calls))
        put_options = session.calls[-1][2]
        self.assertEqual(put_options["json"]["sha"], "old-sha")
        published = json.loads(base64.b64decode(put_options["json"]["content"]))
        self.assertEqual(set(published), {"schema_version", "published_at", "summary"})
        self.assertEqual(set(published["summary"]), {"source_id", "updated_at", "data"})
        self.assertEqual(published["summary"]["data"], summary["data"])
        self.assertNotIn("secret-token", json.dumps(published))
        self.assertEqual(session.calls[-1][1], self.github.GITHUB_CONTENT_URL)

    def test_github_publish_refuses_public_repository_and_redirects(self):
        import asyncio
        import types

        class Response:
            def __init__(self, status, payload=None):
                self.status, self.payload = status, payload
            async def __aenter__(self):
                return self
            async def __aexit__(self, *args):
                return False
            async def json(self):
                return self.payload

        class Session:
            def __init__(self, response):
                self.response, self.calls = response, []
            def get(self, url, **kwargs):
                self.calls.append((url, kwargs))
                return self.response

        async def exercise():
            public_session = Session(Response(200, {"private": False}))
            with self.assertRaises(self.github.GitHubPublishError) as public_error:
                await self.github.GitHubSummaryPublisher(
                    types.SimpleNamespace(session=public_session), "private-token"
                ).async_publish(validation.validate_summary(valid_payload()), "2026-12-23T15:30:00+00:00")
            self.assertEqual(public_error.exception.reason, "repository_not_private")
            self.assertEqual(len(public_session.calls), 1)

            redirect_session = Session(Response(302, {"private": True}))
            with self.assertRaises(self.github.GitHubPublishError) as redirect_error:
                await self.github.GitHubSummaryPublisher(
                    types.SimpleNamespace(session=redirect_session), "private-token"
                ).async_publish(validation.validate_summary(valid_payload()), "2026-12-23T15:30:00+00:00")
            self.assertEqual(redirect_error.exception.reason, "redirect_rejected")
            self.assertEqual(len(redirect_session.calls), 1)
            self.assertIs(redirect_session.calls[0][1]["allow_redirects"], False)

        asyncio.run(exercise())

    def test_github_repository_validation_reports_authentication_failure(self):
        import asyncio
        import types

        class Response:
            status = 401
            async def __aenter__(self):
                return self
            async def __aexit__(self, *args):
                return False
        class Session:
            def get(self, url, **kwargs):
                self.url, self.kwargs = url, kwargs
                return Response()

        session = Session()
        with self.assertRaises(self.github.GitHubPublishError) as error:
            asyncio.run(self.github.async_validate_private_repository(
                types.SimpleNamespace(session=session), "bad-token"
            ))
        self.assertEqual(error.exception.reason, "invalid_auth")
        self.assertEqual(session.url, self.github.GITHUB_REPO_URL)
        self.assertIs(session.kwargs["allow_redirects"], False)

    def test_openfoodfacts_normalizes_declared_basis_energy_units_and_unknowns(self):
        product = self.http._off_product({
            "code": "5000159484695",
            "product_name": "Baked beans",
            "brands": ["Example"],
            "nutrition_data_per": "100g",
            "nutriments": {
                "energy-kcal_100g": "0",
                "energy-kj_100g": 418.4,
                "proteins_100g": "5.2",
                "carbohydrates_100g": None,
                "fat_100g": -1,
            },
        })
        self.assertEqual(product["kcal"], 0)
        self.assertEqual(product["protein"], 5.2)
        self.assertIsNone(product["carbs"])
        self.assertIsNone(product["fat"])
        self.assertEqual(product["basis"], "100g")
        self.assertEqual(product["url"], "https://world.openfoodfacts.org/product/5000159484695")
        self.assertIsNone(self.http._off_product({"code": "not-a-barcode", "product_name": "bad"}))

        converted = self.http._off_product({
            "code": "5000159484695", "product_name": "Energy", "nutrition_data_per": "100g",
            "nutriments": {"energy-kj_100g": 418.4},
        })
        self.assertAlmostEqual(converted["kcal"], 100)
        unspecified_energy = self.http._off_product({
            "code": "5000159484695", "product_name": "Unknown energy", "nutrition_data_per": "100g",
            "nutriments": {"energy_100g": 418.4},
        })
        self.assertIsNone(unspecified_energy["kcal"], "generic energy unit is not guessed")

        liquid = self.http._off_product({
            "code": "5000159484696", "product_name": "Oat drink", "nutrition_data_per": "100ml",
            "nutriments": {"energy-kj_100ml": 188, "proteins_100ml": 1.1, "carbohydrates_100ml": 6.7, "fat_100ml": 1.4},
        })
        self.assertEqual(liquid["basis"], "100ml")
        self.assertAlmostEqual(liquid["kcal"], 188 / 4.184)
        self.assertEqual(liquid["protein"], 1.1)
        mismatched = self.http._off_product({
            "code": "5000159484696", "product_name": "Mismatched basis", "nutrition_data_per": "100ml",
            "nutriments": {"energy-kcal_100g": 200, "proteins_100g": 4},
        })
        self.assertIsNone(mismatched["kcal"], "per-100-g values cannot be silently treated as per-100-ml")
        self.assertIsNone(mismatched["protein"])
        self.assertIsNone(self.http._off_product({
            "code": "5000159484697", "product_name": "No basis", "nutriments": {"energy-kcal_100g": 10},
        }))

    def test_authenticated_searchalicious_proxy_is_bounded_and_sanitizes_query(self):
        import asyncio
        import types

        class Content:
            def __init__(self, body): self.body = body
            async def read(self, size):
                chunk, self.body = self.body[:size], self.body[size:]
                return chunk
        class UpstreamResponse:
            status = 200
            content_length = None
            def __init__(self):
                self.content = Content(json.dumps({"hits": [
                    {"code": "5000159484695", "product_name": "Beans", "brands": ["Example"], "nutrition_data_per": "100g", "nutriments": {"energy-kcal_100g": 75, "proteins_100g": 4, "carbohydrates_100g": 12, "fat_100g": None}},
                    {"code": "bad-code", "product_name": "Ignore me", "nutrition_data_per": "100g", "nutriments": {}},
                ]}).encode())
            async def __aenter__(self): return self
            async def __aexit__(self, *args): return False
        class Session:
            def __init__(self): self.calls = []
            def post(self, url, **kwargs):
                self.calls.append((url, kwargs))
                return UpstreamResponse()
        session = Session()
        original = self.http.async_get_clientsession
        self.http.async_get_clientsession = lambda hass: session
        try:
            manager = types.SimpleNamespace(active=True, hass=object())
            view = self.http.OpenFoodFactsView(manager)
            self.assertTrue(view.requires_auth)
            class Request: query = {"search_terms": 'beans" OR countries:"en:us & rice'}
            result = asyncio.run(view.get(Request()))
            self.assertEqual(result.status, 200)
            self.assertEqual(len(result.payload["products"]), 1)
            self.assertEqual(result.payload["products"][0]["kcal"], 75)
            self.assertIsNone(result.payload["products"][0]["fat"])
            url, options = session.calls[0]
            self.assertEqual(url, "https://search.openfoodfacts.org/search")
            query = options["json"]["q"]
            self.assertEqual(query, '"beans" AND "OR" AND "countries" AND "en" AND "us" AND "rice" AND countries:"en:united-kingdom"')
            self.assertEqual(options["json"]["langs"], ["en"])
            self.assertEqual(options["json"]["page_size"], 10)
            self.assertEqual(options["json"]["fields"], self.http._OFF_FIELDS)
            self.assertEqual(options["headers"]["User-Agent"], self.http._OFF_USER_AGENT)
            self.assertIs(options["allow_redirects"], False)
            class BadRequest: query = {"search_terms": "x" * 81}
            self.assertEqual(asyncio.run(view.get(BadRequest())).status, 400)
            self.assertEqual(len(session.calls), 1)
            class RetryRequest: query = {"search_terms": "another food"}
            self.assertEqual(asyncio.run(view.get(RetryRequest())).status, 429)
            self.assertEqual(len(session.calls), 1)
        finally:
            self.http.async_get_clientsession = original

    def test_search_proxy_returns_generic_error_on_upstream_failure(self):
        import asyncio
        import types

        class UpstreamResponse:
            status = 503
            async def __aenter__(self): return self
            async def __aexit__(self, *args): return False
        class Session:
            def post(self, url, **kwargs): return UpstreamResponse()

        original = self.http.async_get_clientsession
        self.http.async_get_clientsession = lambda hass: Session()
        try:
            view = self.http.OpenFoodFactsView(types.SimpleNamespace(active=True, hass=object()))
            class Request: query = {"search_terms": "private query"}
            result = asyncio.run(view.get(Request()))
            self.assertEqual(result.status, 502)
            self.assertEqual(result.payload, {"error": "food_service_unavailable"})
            self.assertNotIn("private query", str(result.payload))
        finally:
            self.http.async_get_clientsession = original

    def test_openfoodfacts_response_stream_is_bounded_before_json_parse(self):
        import asyncio

        class Stream:
            def __init__(self, body): self.body, self.bytes_read = body, 0
            async def read(self, size):
                chunk, self.body = self.body[:size], self.body[size:]
                self.bytes_read += len(chunk)
                return chunk
        class Response:
            def __init__(self, body, content_length=None):
                self.content = Stream(body)
                self.content_length = content_length

        limit = self.http._OFF_MAX_RESPONSE_BYTES
        exact = Response(b"x" * limit)
        self.assertEqual(len(asyncio.run(self.http._read_bounded_off_response(exact))), limit)
        streamed = Response(b"x" * (limit + 1))
        with self.assertRaises(self.http._OffResponseTooLarge):
            asyncio.run(self.http._read_bounded_off_response(streamed))
        self.assertEqual(streamed.content.bytes_read, limit + 1, "unknown-length streams stop after the first byte over limit")
        declared = Response(b"must not be read", limit + 1)
        with self.assertRaises(self.http._OffResponseTooLarge):
            asyncio.run(self.http._read_bounded_off_response(declared))
        self.assertEqual(declared.content.bytes_read, 0, "oversized Content-Length is rejected before reading")

    def test_manager_persists_idempotently_and_rejects_conflicts(self):
        import asyncio

        class Store:
            def __init__(self):
                self.saved = []
            async def async_save(self, value):
                self.saved.append(value)

        store = Store()
        manager = self.integration.SummaryManager(store, None)
        payload = validation.validate_summary(valid_payload())

        async def exercise():
            self.assertEqual(await manager.async_accept(payload), "saved")
            self.assertEqual(await manager.async_accept(payload), "duplicate")
            stale = dict(payload)
            stale["updated_at"] = "2026-12-23T15:19:00+00:00"
            with self.assertRaises(self.integration.SummaryConflictError):
                await manager.async_accept(stale)
            other_source = dict(payload)
            other_source["source_id"] = "different-device"
            other_source["updated_at"] = "2026-12-23T15:21:00+00:00"
            with self.assertRaises(self.integration.SummaryConflictError):
                await manager.async_accept(other_source)

        asyncio.run(exercise())
        self.assertEqual(len(store.saved), 1)
        self.assertEqual(manager.summary["source_id"], "device-id-abc")
