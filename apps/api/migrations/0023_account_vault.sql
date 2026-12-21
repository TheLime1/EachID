-- Prelaunch cutover. Stop old API writers first. No organization workspace
-- can be mapped to a personal owner automatically.
LOCK TABLE workspaces, vault_entries, vault_keys IN ACCESS EXCLUSIVE MODE;
--> statement-breakpoint
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM workspaces WHERE clerk_organization_id IS NOT NULL OR clerk_user_id IS NULL) THEN
    RAISE EXCEPTION 'Resolve legacy organization workspaces before this migration';
  END IF;
END $$;
--> statement-breakpoint
-- Old API grants authorized ciphertext only. Existing client-encrypted
-- credentials are unreadable by the server. Preserve inventory and mail.
DELETE FROM vault_keys;
--> statement-breakpoint
DELETE FROM vault_entries;
--> statement-breakpoint
ALTER TABLE vault_keys ADD COLUMN local_bot boolean DEFAULT false NOT NULL;
--> statement-breakpoint
ALTER TABLE vault_entries
  DROP CONSTRAINT vault_entry_key,
  DROP COLUMN vault_key_id,
  ADD COLUMN wrapped_key text NOT NULL,
  ADD COLUMN wrap_iv text NOT NULL;
--> statement-breakpoint
ALTER TABLE workspaces
  DROP CONSTRAINT workspace_vault_key,
  DROP COLUMN vault_key_id,
  DROP CONSTRAINT workspaces_one_owner,
  DROP COLUMN clerk_organization_id,
  DROP COLUMN default_domain,
  ALTER COLUMN clerk_user_id SET NOT NULL;
