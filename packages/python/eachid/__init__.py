"""Read inbox identities in the active EachID organization."""
import json
import os
from urllib.parse import urlencode, urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener


class _NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


def list_identities(base_url=None, token=None):
    base = urlsplit(base_url or os.getenv("EACHID_API_URL") or "https://web-production-54430a4d.up.railway.app")
    local = base.hostname in {"localhost", "127.0.0.1", "::1"}
    if not base.hostname or base.username or base.password or not (base.scheme == "https" or (local and base.scheme == "http")):
        raise ValueError("Use an HTTPS API origin or HTTP on localhost.")
    token = token or os.getenv("EACHID_TOKEN")
    if not token:
        raise ValueError("Set EACHID_TOKEN to a Clerk session token for an active organization.")
    request = Request(f"{base.scheme}://{base.netloc}/v1/identities", headers={"Authorization": f"Bearer {token}"})
    with build_opener(_NoRedirect()).open(request, timeout=10) as response:
        identities = json.load(response)
    for identity in identities:
        query = urlencode({"view": "Messages", "inbox": identity["id"]})
        identity["inboxUrl"] = f"https://eachid.dev/workspace?{query}"
    return identities
