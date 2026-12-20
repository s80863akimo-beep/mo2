"""Exercise both calendar routes without contacting Google or Supabase."""

import json
import os
import unittest
from unittest.mock import patch

import httpx
from fastapi.testclient import TestClient
from google.auth.exceptions import RefreshError
from google.oauth2.credentials import Credentials

import main


class PrivateCalendarTest(unittest.TestCase):
    OWNER = "b59c7026-c746-4d38-ad11-9d70a921c2c8"
    OTHER = "e818308b-2d9a-4fd3-a254-a421294de007"
    PRIVATE = {
        "calendar_id": "a1" * 32 + "@group.calendar.google.com",
        "owner_id": OWNER,
        "client_id": "fixture-client.apps.googleusercontent.com",
        "client_secret": "fixture-google-secret",
        "refresh_token": "fixture-refresh-token",
    }
    GUARD = {"calendarSourceGuard": 1}

    def setUp(self):
        # Leave the old settings present: failure must never silently use them.
        self.enterContext(patch.dict(os.environ, {
            "CALENDAR_ID": "legacy@example.invalid",
            "GOOGLE_API_KEY": "fixture-legacy-key",
            "GOOGLE_CALENDAR_OAUTH_JSON": json.dumps(self.PRIVATE),
        }))
        self.enterContext(patch.multiple(
            main, REQUIRE_AUTH=True, SUPABASE_URL="https://auth.example.invalid",
            SUPABASE_PUBLISHABLE_KEY="test-publishable",
        ))
        self.verify = self.enterContext(patch.object(httpx.AsyncClient, "get"))
        self.verify.return_value = httpx.Response(200, json={"id": self.OWNER})
        self.build = self.enterContext(patch.object(main, "build"))
        self.fetch = self.enterContext(patch.object(main, "fetch_calendar_events", return_value=[]))
        self.client = self.enterContext(TestClient(main.app))
        self.client.headers["Authorization"] = "Bearer fixture-session"

    def assert_no_calendar_access(self):
        self.build.assert_not_called()
        self.fetch.assert_not_called()

    def assert_private_values_absent(self, response):
        for value in (*self.PRIVATE.values(), "fixture-legacy-key", "fixture-session"):
            self.assertNotIn(value, response.text)

    def test_private_sync_reads_only_the_configured_calendar_with_readonly_oauth(self):
        response = self.client.post("/api/sync", json={
            **self.GUARD, "calendar_id": "not-selected@example.invalid",
        })
        self.assertEqual(response.status_code, 200)
        self.assertIs(response.json()["preserveExistingCalendarOrders"], True)
        self.assertIn("no-store", response.headers.get("cache-control", ""))
        self.assert_private_values_absent(response)
        self.verify.assert_awaited_once()
        self.build.assert_called_once()
        options = self.build.call_args.kwargs
        self.assertNotIn("developerKey", options)
        credentials = options["credentials"]
        self.assertIsInstance(credentials, Credentials)
        self.assertEqual(credentials.token_uri, "https://oauth2.googleapis.com/token")
        self.assertEqual(list(credentials.scopes), [
            "https://www.googleapis.com/auth/calendar.events.readonly"
        ])
        for key in ("client_id", "client_secret", "refresh_token"):
            self.assertEqual(getattr(credentials, key), self.PRIVATE[key])
        self.fetch.assert_called_once()
        self.assertEqual(self.fetch.call_args.args[1], self.PRIVATE["calendar_id"])

    def test_public_endpoints_only_expose_readiness(self):
        os.environ.pop("CALENDAR_ID")
        os.environ.pop("GOOGLE_API_KEY")
        del self.client.headers["Authorization"]
        for path, flag in (("/api/config", "calendar_configured"), ("/health", "configured")):
            with self.subTest(path=path):
                response = self.client.get(path)
                self.assertEqual(response.status_code, 200)
                self.assertIs(response.json()[flag], True)
                self.assert_private_values_absent(response)
        self.verify.assert_not_awaited()
        self.assert_no_calendar_access()

    def test_guard_required_even_for_owner_and_get_cannot_bypass_it(self):
        for method, payload in (
            ("POST", {}), ("POST", {"calendarSourceGuard": 0}),
            ("POST", {"calendarSourceGuard": True}), ("POST", {"calendarSourceGuard": "1"}),
            ("GET", None), ("GET", self.GUARD),
        ):
            with self.subTest(method=method, payload=payload):
                response = self.client.request(method, "/api/sync", json=payload)
                self.assertEqual(response.status_code, 409)
        self.assert_no_calendar_access()

    def test_expired_refresh_token_does_not_leak_or_retry_the_old_calendar(self):
        self.fetch.side_effect = RefreshError(self.PRIVATE["refresh_token"])
        with self.assertLogs(main.logger, level="WARNING") as logs:
            response = self.client.post("/api/sync", json=self.GUARD)
        self.assertEqual(response.status_code, 503)
        self.assert_private_values_absent(response)
        self.assertNotIn(self.PRIVATE["refresh_token"], "\n".join(logs.output))
        self.fetch.assert_called_once()
        self.build.assert_called_once()
        self.assertNotIn("developerKey", self.build.call_args.kwargs)

    def test_private_owner_is_the_verified_user_not_a_claim_in_the_payload(self):
        self.verify.return_value = httpx.Response(200, json={
            "id": self.OTHER, "user_metadata": {"id": self.OWNER},
        })
        response = self.client.post("/api/sync", json={**self.GUARD, "owner_id": self.OWNER})
        self.assertEqual(response.status_code, 403)
        self.assert_private_values_absent(response)
        del self.client.headers["Authorization"]
        self.assertEqual(self.client.post("/api/sync", json=self.GUARD).status_code, 401)
        self.assert_no_calendar_access()

    def test_private_mode_refuses_disabled_or_incomplete_auth(self):
        for key, value in (("REQUIRE_AUTH", False), ("SUPABASE_URL", ""),
                           ("SUPABASE_PUBLISHABLE_KEY", "")):
            with self.subTest(key=key), patch.object(main, key, value):
                self.assertFalse(main.calendar_sync_configured())
                self.assertEqual(self.client.post("/api/sync", json=self.GUARD).status_code, 503)
        self.assert_no_calendar_access()

    def test_invalid_private_settings_never_fall_back_to_legacy_key(self):
        bad_configs = [
            "{", "[]", "null", "{}",
            json.dumps(dict(self.PRIVATE, owner_id="not-a-uuid")),
            json.dumps(dict(self.PRIVATE, calendar_id="primary")),
            *(json.dumps({**self.PRIVATE, key: ""}) for key in self.PRIVATE),
        ]
        for index, raw in enumerate(bad_configs):
            with self.subTest(index=index), patch.dict(os.environ, {"GOOGLE_CALENDAR_OAUTH_JSON": raw}):
                self.assertFalse(main.calendar_sync_configured())
                response = self.client.post("/api/sync", json=self.GUARD)
                self.assertEqual(response.status_code, 503)
                self.assert_private_values_absent(response)
        self.assert_no_calendar_access()

    def test_legacy_calendar_still_supports_get_and_post_without_the_guard(self):
        os.environ.pop("GOOGLE_CALENDAR_OAUTH_JSON")
        for method in ("GET", "POST"):
            with self.subTest(method=method):
                response = self.client.request(method, "/api/sync")
                self.assertEqual(response.status_code, 200)
                self.assertIs(response.json()["preserveExistingCalendarOrders"], False)
                self.assertIn("no-store", response.headers.get("cache-control", ""))
                self.assertEqual(self.build.call_args.kwargs["developerKey"], "fixture-legacy-key")
                self.assertEqual(self.fetch.call_args.args[1], "legacy@example.invalid")
