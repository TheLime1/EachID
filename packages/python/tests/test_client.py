import hashlib
import hmac
import json
import os
import sys
import threading
import unittest
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
from unittest.mock import Mock, patch
from urllib.parse import parse_qs, urlsplit

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from eachid import EachID, EachIDError, list_identities, verify_webhook


ID = "aae33911-9d28-4c31-82b0-b25e2d85762c"
KEY = "3aee02cd-bef4-4e51-afbf-143071f76430"


class Fixture(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def handle_request(self):
        parsed = urlsplit(self.path)
        payload = self.rfile.read(int(self.headers.get("Content-Length", 0)))
        self.server.calls.append((self.command, parsed.path, parse_qs(parsed.query),
                                  json.loads(payload) if payload else None, self.headers))
        status, value = self.server.result
        self.send_response(status)
        if status == 302:
            self.send_header("Location", "/unexpected")
        self.end_headers()
        if status != 204:
            self.wfile.write(json.dumps(value).encode())

    do_GET = do_POST = do_PATCH = do_DELETE = handle_request


class ClientTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.server = HTTPServer(("127.0.0.1", 0), Fixture)
        cls.base = f"http://127.0.0.1:{cls.server.server_port}"
        thread = threading.Thread(target=cls.server.serve_forever, daemon=True)
        thread.start()
        cls.addClassCleanup(cls.server.server_close)
        cls.addClassCleanup(cls.server.shutdown)

    def setUp(self):
        self.server.calls = []
        self.server.result = 200, {}
        self.client = EachID("fixture", base_url=self.base)

    def assert_request(self, http_method, path, body=None, **query):
        request = self.server.calls[-1]
        self.assertEqual(request[:4], (http_method, "/v1/" + path, {k: [v] for k, v in query.items()}, body))
        self.assertEqual(request[4]["Authorization"], "Bearer fixture")
        if body is not None:
            self.assertEqual(request[4]["Content-Type"], "application/json")

    def test_browser_key_management(self):
        self.client.browser_key_status()
        self.assert_request("GET", "browser/key")
        self.client.set_browser_key("test-browser-key")
        self.assert_request("POST", "browser/key", {"apiKey": "test-browser-key"})
        self.client.remove_browser_key()
        self.assert_request("DELETE", "browser/key")

    def test_legacy_helper_and_paginated_identities(self):
        self.server.result = 200, [{"id": ID}]
        with patch.dict(os.environ, EACHID_TOKEN="fixture", EACHID_API_URL=self.base):
            rows = list_identities()
        self.assert_request("GET", "identities")
        self.assertTrue(rows[0]["inboxUrl"].endswith("inbox=" + ID))
        self.server.result = 200, {"items": [{"id": ID}], "total": 1}
        result = self.client.list_identities(q="name + more")
        self.assertEqual(result["items"], rows)
        self.assert_request("GET", "identities", q="name + more", page="1", size="25")

    def test_inboxes_and_stable_retry_ids(self):
        self.client.create_agent("Work", "work@example.org", idempotency_key=KEY)
        self.assert_request("POST", "agents", {"name": "Work", "email": "work@example.org"})
        self.assertEqual(self.server.calls[-1][4]["Idempotency-Key"], KEY)
        self.client.update_agent(ID, name="Games")
        self.assert_request("PATCH", "identities/" + ID, {"name": "Games", "agent": "Games"})
        self.client.provision_inboxes("Games", idempotency_key=KEY, count=2, remember=False)
        self.assert_request("POST", "inboxes/provision", {
            "idempotencyKey": KEY, "service": "Games", "count": 2, "remember": False,
        })
        self.client.set_inbox_preferences(automatic=False)
        self.assert_request("PATCH", "inboxes/preferences", {"automatic": False})
        self.client.provision_inboxes("Demo", idempotency_key=ID, reuse=False)
        self.assert_request("POST", "inboxes/provision", {
            "idempotencyKey": ID, "service": "Demo", "count": 1, "reuse": False,
        })

    def test_wait_for_message_and_read_receipts(self):
        since = "2026-12-01T00:00:00Z"
        message = {"id": KEY, "sender": "agent@example.org", "receivedAt": since}
        self.server.result = 200, {"timedOut": False, "message": message}
        with patch.object(self.client._opener, "open", wraps=self.client._opener.open) as opened:
            result = self.client.wait_for_message(ID, sender="example.org", since=since, timeout_seconds=60)
            self.assertEqual(opened.call_args.kwargs["timeout"], 75)
        self.assertEqual(result["message"], message)
        self.assert_request("POST", "messages/wait", {
            "inbox": ID, "sender": "example.org", "since": since, "timeoutSeconds": 60,
        })
        self.server.result = 200, {"updated": 2}
        self.assertEqual(self.client.mark_all_as_read(ID)["updated"], 2)
        self.assert_request("POST", "messages/read-all", {"inbox": ID})
        self.client.mark_all_as_read()
        self.assert_request("POST", "messages/read-all", {})
        with self.assertRaises(ValueError):
            self.client.mark_all_as_read("")
        with self.assertRaises(ValueError):
            self.client.wait_for_message(ID, timeout_seconds=61)

    def test_mail_history_and_deletion(self):
        self.client.list_messages(inbox=ID, unread=True)
        self.assert_request("GET", "messages", inbox=ID, unread="true", page="1", size="25")
        self.client.read_message(ID, html=True)
        self.assert_request("GET", "messages/" + ID, format="html")
        self.client.list_history(inbox=ID, q="create_agent", page=3)
        self.assert_request("GET", "history", inbox=ID, q="create_agent", page="3", size="25")
        self.server.result = 204, None
        self.assertIsNone(self.client.delete_message(ID))
        self.assert_request("DELETE", "messages/" + ID)

    def test_inventory(self):
        self.client.list_inventory(page=2, size=5, q="a&b", inbox=ID, status="pending",
                                   method="sso", service="example.org")
        self.assert_request("GET", "inventory", page="2", size="5", q="a&b", inbox=ID,
                            status="pending", method="sso", service="example.org")
        self.server.result = 201, {"id": KEY, "hasPassword": False}
        entry = self.client.create_inventory_entry(ID, "example.org", status="pending", method="sso", username="demo")
        self.assert_request("POST", "inventory", {
            "identityId": ID, "service": "example.org", "status": "pending", "method": "sso",
            "username": "demo",
        })
        self.assertFalse(entry["hasPassword"])
        self.server.result = 200, {"id": KEY, "hasPassword": True}
        self.client.update_inventory_entry(entry["id"], status="active", method="password")
        self.assert_request("PATCH", "inventory/" + KEY, {"status": "active", "method": "password"})
        self.client.update_inventory_entry(entry["id"], status="active", method="sso", username=None)
        self.assert_request("PATCH", "inventory/" + KEY, {"status": "active", "method": "sso", "username": None})
        self.server.result = 409, {"error": "Linked login"}
        with self.assertRaises(EachIDError) as error:
            self.client.delete_inventory_entry(KEY)
        self.assertEqual(error.exception.status, 409)
        self.server.result = 200, {"id": KEY}
        self.assertEqual(self.client.delete_inventory_entry(KEY), {"id": KEY})
        self.assert_request("DELETE", "inventory/" + KEY)

    def test_vault_metadata_and_deletion(self):
        self.client.list_vault(inbox=ID, account_id=KEY)
        self.assert_request("GET", "vault", inbox=ID, accountId=KEY, page="1", size="25")
        self.client.list_vault(service="example.org")
        self.assert_request("GET", "vault", service="example.org", page="1", size="25")
        self.client.list_vault(standalone=True)
        self.assert_request("GET", "vault", standalone="1", page="1", size="25")
        self.server.result = 204, None
        self.client.delete_account(KEY)
        self.assert_request("DELETE", "vault/" + KEY)

    def test_plaintext_operations_fail_before_auth_or_transport(self):
        token = Mock(return_value="fixture")
        client = EachID(token, base_url=self.base)
        operations = {
            "save": lambda: client.save_account(ID, "example.org", password="private", username="sensitive"),
            "update": lambda: client.update_password(ID, revision=3, reason="recovery", password="private"),
            "read": lambda: client.reveal_account(ID),
            "batch": lambda: client.reveal_accounts(confirm_plaintext=True, credential_ids=[KEY, ID]),
            "filter": lambda: client.reveal_accounts(confirm_plaintext=True, service="example.org"),
            "status": lambda: client.password_change(ID),
            "review": lambda: client.review_password_change(ID, approve=True),
        }
        for name, operation in operations.items():
            with self.subTest(operation=name):
                with self.assertRaisesRegex(NotImplementedError, "dashboard.*TypeScript SDK") as error:
                    operation()
                self.assertNotIn("private", str(error.exception))
                self.assertNotIn("sensitive", str(error.exception))
                token.assert_not_called()
                self.assertFalse(self.server.calls)

    def test_reverification(self):
        self.server.result = 403, {"clerk_error": {"reason": "reverification-error"}, "error": "private"}
        with self.assertRaises(EachIDError) as error:
            self.client.remove_domain(ID, confirm_domain="example.org")
        self.assert_request("DELETE", "domains/" + ID, {"confirmDomain": "example.org"})
        self.assertEqual(error.exception.status, 403)
        self.assertTrue(error.exception.reverification_required)
        self.assertNotIn("private", str(error.exception))
        self.assertNotIn("fixture", str(error.exception))

    def test_domains_and_hooks(self):
        self.client.add_domain("example.org")
        self.assert_request("POST", "domains", {"name": "example.org"})
        self.client.verify_domain(ID)
        self.assert_request("POST", f"domains/{ID}/verify")
        self.client.remove_domain(ID, confirm_domain="example.org")
        self.assert_request("DELETE", "domains/" + ID, {"confirmDomain": "example.org"})
        self.client.create_webhook("https://example.org/hooks", identity_id=ID)
        self.assert_request("POST", "webhooks", {"url": "https://example.org/hooks", "identityId": ID})
        self.client.delete_webhook(ID)
        self.assert_request("DELETE", "webhooks/" + ID)

    def test_webhook_test_has_no_body_or_retry(self):
        event = {"id": KEY, "delivered": True}
        self.server.result = 200, event
        self.assertEqual(self.client.test_webhook(ID), event)
        self.assert_request("POST", f"webhooks/{ID}/test")
        self.server.result = 429, {"error": "Rate limited"}
        with self.assertRaises(EachIDError) as error:
            self.client.test_webhook(ID)
        self.assertEqual(error.exception.status, 429)
        self.assertEqual(len(self.server.calls), 2)

    def test_cloud(self):
        for task in ("signup", "signin"):
            self.client.request_browser_task(ID, mode="cloud", task=task, website="https://example.test/", idempotency_key=KEY)
            self.assert_request("POST", "browser", {
                "mode": "cloud", "task": task, "identityId": ID, "idempotencyKey": KEY, "website": "https://example.test/",
            })
        self.client.request_browser_task(ID, mode="cloud", task="benchmark", idempotency_key=KEY)
        self.assert_request("POST", "browser", {
            "mode": "cloud", "task": "benchmark", "identityId": ID, "idempotencyKey": KEY,
        })
        self.client.cloud_tasks(status="active")
        self.assert_request("GET", "browser/cloud", page="1", status="active")
        self.client.cloud_usage()
        self.assert_request("GET", "browser/usage")
        self.client.cloud_usage(month="2026-12")
        self.assert_request("GET", "browser/usage", month="2026-12")
        self.client.notifications()
        self.assert_request("GET", "browser/notifications")
        self.client.cancel_browser_task(ID)
        self.assert_request("POST", f"browser/{ID}/cancel")

    def test_token_refresh_and_redirect_refusal(self):
        tokens = iter(["first", "second"])
        client = EachID(token=lambda: next(tokens), base_url=self.base)
        client.inbox_prefix()
        self.server.result = 302, {}
        with self.assertRaises(EachIDError) as error:
            client.list_domains()
        self.assertEqual(error.exception.status, 302)
        self.assertEqual([call[4]["Authorization"] for call in self.server.calls],
                         ["Bearer first", "Bearer second"])

    def test_reject_unsafe_inputs(self):
        for origin in ("http://example.org", "https://user@example.org", "https://example.org/path",
                       "https://example.org?x=1", "http://localhost.example.org"):
            with self.assertRaises(ValueError):
                EachID("fixture", base_url=origin)
        with self.assertRaises(ValueError):
            self.client.read_message("../vault")
        with self.assertRaises(ValueError):
            self.client.list_inventory(inbox="invalid")
        with self.assertRaises(ValueError):
            self.client.delete_inventory_entry("../vault")
        with self.assertRaises(ValueError):
            self.client.test_webhook("../vault")
        with self.assertRaises(ValueError):
            EachID("bad\r\nvalue", base_url=self.base).list_domains()
        self.assertFalse(self.server.calls)

    @patch("eachid.time.time", return_value=1_800_000_000)
    def test_webhook_requires_exact_bytes_valid_hmac_and_fresh_time(self, _clock):
        body = b'{"type":"message.received","id":"example"}'
        for offset in (0, -300, 300, -301, 301):
            timestamp = str(1_800_000_000 + offset)
            signature = hmac.new(b"fixture", timestamp.encode() + b"." + body, hashlib.sha256).hexdigest()
            headers = {"eachid-timestamp": timestamp, "EachID-Signature": "sha256=" + signature}
            self.assertEqual(verify_webhook("fixture", body, headers), abs(offset) <= 300)
            self.assertFalse(verify_webhook("fixture", body + b" ", headers))
            self.assertFalse(verify_webhook("other", body, headers))
        self.assertFalse(verify_webhook("fixture", body, {}))
        self.assertFalse(verify_webhook("fixture", body, {"EachID-Timestamp": "x" * 5000}))
