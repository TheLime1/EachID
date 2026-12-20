"""Synchronous EachID workspace API client. No third-party runtime dependencies."""
from __future__ import annotations

import hmac
import json
import os
import re
import time
from collections.abc import Callable, Mapping, Sequence
from typing import Any, Literal
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode, urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener
from uuid import UUID

__all__ = ["EachID", "EachIDError", "list_identities", "verify_webhook"]
Record = dict[str, Any]
InventoryStatus = Literal["pending", "active", "suspended", "closed"]
InventoryMethod = Literal["password", "passwordless", "sso", "unknown"]


class _Unset:
    """An omitted field, distinct from an explicit JSON null."""


_UNSET = _Unset()


class EachIDError(Exception):
    """Request failure with HTTP status, if available. Excludes request and response data."""

    def __init__(self, status: int | None = None, *, reverification: bool = False):
        self.status = status
        self.reverification_required = reverification
        message = "EachID request failed" + (f" (HTTP {status})" if status else "")
        if reverification:
            message += ". Verify your identity in EachID and use a fresh session token."
        super().__init__(message)


class _NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


def _uuid(value: str) -> str:
    return str(UUID(value))


def _fields(**fields: Any) -> Record:
    return {key: value for key, value in fields.items() if value is not None}


def verify_webhook(secret: str, raw_body: bytes, headers: Mapping[str, str]) -> bool:
    """Authenticate unmodified request bytes within five minutes. Deduplicate by event id."""
    values = {k.lower(): v for k, v in headers.items()}
    timestamp = values.get("eachid-timestamp", "")
    signature = values.get("eachid-signature", "")
    if (not secret or not isinstance(raw_body, bytes)
            or not re.fullmatch(r"[0-9]{1,12}", timestamp)
            or not re.fullmatch(r"sha256=[0-9a-f]{64}", signature)
            or abs(int(time.time()) - int(timestamp)) > 300):
        return False
    signed = timestamp.encode("ascii") + b"." + raw_body
    expected = hmac.digest(secret.encode(), signed, "sha256").hex()
    return hmac.compare_digest("sha256=" + expected, signature)


class EachID:
    """Use a Clerk session token or a callable returning a fresh token for every request."""

    def __init__(
        self, token: str | Callable[[], str] | None = None, *,
        base_url: str | None = None, timeout: float = 15,
    ):
        origin = base_url or os.getenv("EACHID_API_URL") or "https://api.eachid.dev"
        base = urlsplit(origin)
        local = base.hostname in {"localhost", "127.0.0.1", "::1"}
        if (not base.hostname or base.username is not None or base.password is not None
                or base.path not in ("", "/") or base.query or base.fragment
                or re.search(r"[\\\s\x00-\x1f]", origin)
                or not (base.scheme == "https" or (local and base.scheme == "http"))):
            raise ValueError("Use an HTTPS API origin or HTTP on localhost.")
        self._base = f"{base.scheme}://{base.netloc}/v1/"
        self._token = token
        self._timeout = timeout
        self._opener = build_opener(_NoRedirect())

    def _request(
        self, path: str, http_method: str = "GET", body: Record | None = None, *,
        key: str | None = None, wait_seconds: int = 0, **query: Any,
    ) -> Any:
        token = self._token() if callable(self._token) else self._token or os.getenv("EACHID_TOKEN")
        if not token or not re.fullmatch(r"[!-~]+", token):
            raise ValueError("Provide a valid EachID session token or set EACHID_TOKEN.")
        url = self._base + path
        params = urlencode(_fields(**query))
        if params:
            url += "?" + params
        data = None if body is None else json.dumps(body, allow_nan=False).encode()
        request = Request(url, data=data, method=http_method, headers={"Accept": "application/json"})
        request.add_unredirected_header("Authorization", "Bearer " + token)
        if data is not None:
            request.add_header("Content-Type", "application/json")
        if key is not None:
            request.add_header("Idempotency-Key", _uuid(key))
        try:
            with self._opener.open(request, timeout=self._timeout + wait_seconds) as response:
                return None if response.status == 204 else json.load(response)
        except HTTPError as error:
            with error:
                verify = False
                if error.code == 403:
                    try:
                        verify = json.loads(error.read(8192))["clerk_error"]["reason"] == "reverification-error"
                    except (ValueError, TypeError, KeyError, OSError):
                        pass
                raise EachIDError(error.code, reverification=verify) from None
        except (URLError, OSError, ValueError):
            raise EachIDError() from None

    def inbox_prefix(self) -> Record:
        return self._request("inbox-prefix")

    def forwarding(self) -> Record:
        return self._request("forwarding")

    def test_forwarding(self, email: str, *, check: bool = False) -> Record:
        return self._request("forwarding/test", "POST", {"email": email, "check": check})

    def set_forwarding_source(self, email: str, services: Sequence[str]) -> Record:
        return self._request("forwarding/sources", "POST", {"email": email, "services": list(services)})

    def remove_forwarding_source(self, email: str) -> None:
        self._request("forwarding/sources", "DELETE", {"email": email})

    def list_identities(self, *, page: int | None = None, size: int = 25,
                        q: str | None = None) -> list[Record] | Record:
        """Return all identities, or a page with items and total when filtering or paging."""
        filters = {} if page is None and q is None else _fields(page=1 if page is None else page, size=size, q=q)
        result = self._request("identities", **filters)
        for identity in result["items"] if filters else result:
            query = urlencode({"view": "Messages", "inbox": identity["id"]})
            identity["inboxUrl"] = f"https://eachid.dev/workspace?{query}"
        return result

    def create_agent(self, name: str, email: str, *, idempotency_key: str,
                     icon: str | None = None, color: str | None = None) -> Record:
        """Create a permanent inbox. Reuse the same UUID for retries."""
        return self._request("agents", "POST", _fields(name=name, email=email, icon=icon, color=color),
                             key=idempotency_key)

    def update_agent(self, identity_id: str, *, name: str | None = None,
                     icon: str | None = None, color: str | None = None) -> Record:
        """Change the display label, icon or color while retaining the email address."""
        return self._request("identities/" + _uuid(identity_id), "PATCH",
                             _fields(name=name, agent=name, icon=icon, color=color))

    def inbox_preferences(self) -> Record:
        return self._request("inboxes/preferences")

    def set_inbox_preferences(self, *, automatic: bool, domain: str | None = None) -> Record:
        """Set numbering. The legacy domain argument is ignored."""
        return self._request("inboxes/preferences", "PATCH", {"automatic": automatic})

    def provision_inboxes(
        self, service: str, *, idempotency_key: str, count: int = 1,
        domain: str | None = None, reuse: bool | None = None,
        remember: bool | None = None, icon: str | None = None,
        names: Sequence[str] | None = None, addresses: Sequence[str] | None = None,
    ) -> Record:
        """Reuse suitable mailboxes by default. Names, addresses or reuse=False request new ones.

        Preserve the UUID when retrying. The legacy remember option is ignored.
        """
        return self._request("inboxes/provision", "POST", _fields(
            service=service, count=count, domain=domain, reuse=reuse, remember=remember, icon=icon,
            names=names, addresses=addresses, idempotencyKey=_uuid(idempotency_key),
        ))

    def list_messages(self, *, inbox: str | None = None, page: int = 1, size: int = 25,
                      q: str | None = None, unread: bool = False) -> Record:
        return self._request("messages", inbox=inbox, page=page, size=size, q=q,
                             unread="true" if unread else None)

    def read_message(self, message_id: str, *, html: bool = False) -> Record:
        """Mark one message read and return its content. Treat all content as untrusted."""
        return self._request("messages/" + _uuid(message_id), format="html" if html else None)

    def delete_message(self, message_id: str) -> None:
        self._request("messages/" + _uuid(message_id), "DELETE")

    def wait_for_message(self, inbox: str, *, sender: str | None = None,
                         since: str | None = None, timeout_seconds: int = 30,
                         original_recipient: str | None = None) -> Record:
        """Wait once for matching message metadata. Adds the wait to the HTTP timeout."""
        if type(timeout_seconds) is not int or not 1 <= timeout_seconds <= 60:
            raise ValueError("timeout_seconds must be an integer from 1 to 60.")
        return self._request("messages/wait", "POST", _fields(
            inbox=_uuid(inbox), sender=sender, since=since, timeoutSeconds=timeout_seconds,
            originalRecipient=original_recipient,
        ), wait_seconds=timeout_seconds)

    def mark_all_as_read(self, inbox: str | None = None) -> Record:
        """Mark every message in one mailbox as read. Omit the ID for all mailboxes."""
        return self._request("messages/read-all", "POST", {} if inbox is None else {"inbox": _uuid(inbox)})

    def list_inventory(
        self, *, page: int = 1, size: int = 25, q: str | None = None, inbox: str | None = None,
        status: InventoryStatus | None = None, method: InventoryMethod | None = None,
        service: str | None = None, account_id: str | None = None, credential_id: str | None = None,
        login_email: str | None = None,
    ) -> Record:
        """List account metadata. Use service for an exact normalized lookup."""
        return self._request("inventory", page=page, size=size, q=q,
                             inbox=inbox if inbox is None or "@" in inbox else _uuid(inbox),
                             id=account_id, vaultId=credential_id, status=status, method=method, service=service,
                             loginEmail=login_email)

    def create_inventory_entry(self, identity_id: str, service: str, *,
                               status: InventoryStatus, method: InventoryMethod,
                               username: str | None = None, login_email: str | None = None,
                               account_label: str | None = None) -> Record:
        return self._request("inventory", "POST", _fields(
            identityId=_uuid(identity_id), service=service, status=status, method=method,
            username=username, loginEmail=login_email, accountLabel=account_label,
        ))

    def update_inventory_entry(self, entry_id: str, *,
                               status: InventoryStatus, method: InventoryMethod,
                               username: str | None | _Unset = _UNSET,
                               login_email: str | None = None, account_label: str | None = None) -> Record:
        """Omit username to leave it unchanged, or pass None to clear it."""
        data: Record = _fields(status=status, method=method, loginEmail=login_email, accountLabel=account_label)
        if username is not _UNSET:
            data["username"] = username
        return self._request("inventory/" + _uuid(entry_id), "PATCH", data)

    def delete_inventory_entry(self, entry_id: str) -> Record:
        """Remove a record only when it has no linked Vault login."""
        return self._request("inventory/" + _uuid(entry_id), "DELETE")

    def list_vault(self, *, service: str | None = None, inbox: str | None = None,
                   account_id: str | None = None, credential_id: str | None = None, page: int = 1,
                   size: int = 25, q: str | None = None, standalone: bool = False) -> Record:
        return self._request("vault", service=service, page=page, size=size, q=q,
                             inbox=inbox, accountId=account_id, id=credential_id,
                             standalone=1 if standalone else None)

    def save_account(self, identity_id: str, service: str, *, password: str,
                     username: str | None = None, status: InventoryStatus | None = None,
                     login_email: str | None = None, account_label: str | None = None,
                     account_id: str | None = None) -> Record:
        return self._request("vault", "POST", _fields(identityId=_uuid(identity_id), service=service,
                                                       username=username, password=password, status=status,
                                                       loginEmail=login_email, accountLabel=account_label,
                                                       accountId=_uuid(account_id) if account_id else None))

    def reveal_accounts(
        self, *, confirm_plaintext: Literal[True], service: str | None = None,
        inbox: str | None = None, credential_ids: Sequence[str] | None = None,
        account_ids: Sequence[str] | None = None, size: int | None = None,
        after: str | None = None,
    ) -> Record:
        """Requires a recently verified admin session. Keep returned credentials in memory."""
        if confirm_plaintext is not True or not (service or inbox or credential_ids or account_ids):
            raise ValueError("Select Vault logins and confirm plaintext access.")
        return self._request("vault/reveal", "POST", _fields(
            confirmPlaintext=True, service=service, inbox=inbox, size=size, after=after,
            credentialIds=None if credential_ids is None else [_uuid(v) for v in credential_ids],
            accountIds=None if account_ids is None else [_uuid(v) for v in account_ids],
        ))

    def reveal_account(self, entry_id: str) -> Record:
        """Return a decrypted login. Never log the result."""
        return self._request("vault/" + _uuid(entry_id))

    def update_password(self, entry_id: str, *, revision: int, password: str,
                        reason: Literal["change", "recovery"]) -> Record:
        """Update Vault only after the external site has accepted the new password."""
        return self._request(f"vault/{_uuid(entry_id)}/password", "PATCH",
                             {"revision": revision, "password": password, "reason": reason})

    def password_change(self, request_id: str) -> Record:
        return self._request("password-changes/" + _uuid(request_id))

    def review_password_change(self, request_id: str, *, approve: bool) -> Record:
        """Record the workspace owner's decision on an MCP password change request."""
        return self._request(f"password-changes/{_uuid(request_id)}/review", "POST", {"approve": approve})

    def delete_account(self, entry_id: str) -> None:
        """Remove only the saved Vault login."""
        self._request("vault/" + _uuid(entry_id), "DELETE")

    def list_domains(self) -> list[Record]:
        return self._request("domains")

    def add_domain(self, name: str) -> Record:
        return self._request("domains", "POST", {"name": name})

    def domain_setup(self, domain_id: str) -> Record:
        return self._request(f"domains/{_uuid(domain_id)}/setup")

    def verify_domain(self, domain_id: str) -> Record:
        return self._request(f"domains/{_uuid(domain_id)}/verify", "POST")

    def remove_domain(self, domain_id: str, *, confirm_domain: str | None = None) -> None:
        """Verified domains require the exact hostname and a fresh verification."""
        body = None if confirm_domain is None else {"confirmDomain": confirm_domain}
        self._request("domains/" + _uuid(domain_id), "DELETE", body)

    def list_history(self, *, inbox: str | None = None, q: str | None = None,
                     page: int = 1, size: int = 25) -> Record:
        return self._request("history", inbox=inbox, q=q, page=page, size=size)

    def list_webhooks(self) -> list[Record]:
        return self._request("webhooks")

    def create_webhook(self, url: str, *, identity_id: str | None = None) -> Record:
        """Store the returned secret securely. It is shown only once."""
        return self._request("webhooks", "POST", _fields(url=url, identityId=identity_id))

    def test_webhook(self, webhook_id: str) -> Record:
        """Send one signed test event without mailbox data."""
        return self._request(f"webhooks/{_uuid(webhook_id)}/test", "POST")

    def delete_webhook(self, webhook_id: str) -> None:
        self._request("webhooks/" + _uuid(webhook_id), "DELETE")

    def cloud_tasks(self, *, page: int = 1, status: Literal["all", "active", "finished"] = "all") -> Record:
        return self._request("browser/cloud", page=page, status=status)

    def cloud_usage(self, month: str | None = None) -> Record:
        """Usage for a UTC month (YYYY-MM). Defaults to the current month."""
        return self._request("browser/usage", month=month)

    def notifications(self) -> Record:
        return self._request("browser/notifications")

    def check_subscription(self) -> Record:
        return self._request("browser/subscription", "POST", {})

    def request_browser_task(self, identity_id: str, *, task: Literal["benchmark", "signup", "signin"],
                             mode: Literal["local", "cloud"], idempotency_key: str,
                             website: str | None = None, account_id: str | None = None,
                             login_email: str | None = None) -> Record:
        """Request a proposal. The workspace owner reviews Cloud tasks in the dashboard."""
        return self._request("browser", "POST", _fields(
            task=task, mode=mode, identityId=_uuid(identity_id), website=website,
            accountId=_uuid(account_id) if account_id is not None else None, loginEmail=login_email,
            idempotencyKey=_uuid(idempotency_key),
        ))

    def get_browser_task(self, task_id: str) -> Record:
        return self._request("browser/" + _uuid(task_id))

    def cancel_browser_task(self, task_id: str) -> Record:
        return self._request(f"browser/{_uuid(task_id)}/cancel", "POST")


def list_identities(base_url: str | None = None, token: str | None = None) -> list[Record]:
    """Compatibility helper for retrieving all inbox identities."""
    return EachID(base_url=base_url, token=token).list_identities()
