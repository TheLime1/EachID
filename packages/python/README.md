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

Use the EachID dashboard or the updated TypeScript SDK with your local Vault key to save, reveal, or update encrypted credentials. Keep that key separate from your API token. Never place credentials in search filters, labels, inventory usernames, or other metadata. EachID can read these fields.

The legacy Python methods `save_account`, `update_password`, `reveal_account`, `reveal_accounts`, `password_change`, and `review_password_change` now raise `NotImplementedError` locally before requesting a token or sending data. Remove these calls from existing scripts. Older client versions may still transmit plaintext credentials even when the server rejects the request.

Cloud signup and sign-in requests also fail locally. Perform those actions on a trusted device. Cloud benchmarks remain available. The `delete_account` method still removes a saved login when authorized.
