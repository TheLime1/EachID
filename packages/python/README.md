# EachID Python client

Install from the repository root with `python -m pip install ./packages/python`. Python 3.10 or newer is required. Supply a callable that returns a current session token, or set `EACHID_TOKEN` in your process environment.

## Vault access

Use `list_vault` to find saved entries and `list_inventory` to check account status and password presence. For example, this reads only metadata.

```python
from eachid import EachID

client = EachID()
entries = client.list_vault(service="example.org")
count = entries["total"]
```

Use the EachID dashboard or TypeScript SDK to save, reveal or update credentials. EachID encrypts stored credentials and can decrypt them for authorized requests. Never place credentials in search filters, labels, inventory usernames, or other metadata. EachID can read these fields.

Use `delete_account` to remove a saved login from Vault. The website account and its mailbox stay intact.

## Browser tasks

EachID Cloud supports website signups, sign-ins and login benchmarks. Each request through this SDK requires workspace approval.
