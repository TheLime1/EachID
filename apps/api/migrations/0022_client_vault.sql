-- DESTRUCTIVE pre-launch cutover. Stop the old API and Cloud workers first.
-- Revoke existing script grants and erase server-readable login envelopes,
-- including dependent password change requests. Preserve account inventory,
-- workspaces, mailboxes, messages and unrelated service keys.
DELETE FROM vault_keys;
--> statement-breakpoint
DELETE FROM vault_entries;
--> statement-breakpoint
ALTER TABLE workspaces ADD COLUMN vault_key_id text
  CHECK (vault_key_id ~ '^[0-9a-f]{64}$'),
  ADD CONSTRAINT workspace_vault_key UNIQUE (id, vault_key_id);
--> statement-breakpoint
ALTER TABLE vault_entries DROP COLUMN wrapped_key, DROP COLUMN wrap_iv,
  ADD COLUMN vault_key_id text NOT NULL,
  ADD CONSTRAINT vault_entry_key FOREIGN KEY (workspace_id, vault_key_id)
    REFERENCES workspaces (id, vault_key_id);
