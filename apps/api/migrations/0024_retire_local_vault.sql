-- Revoke paired devices and pending approvals before removing their scope.
-- Ordinary API tokens keep their existing permissions.
LOCK TABLE vault_keys IN ACCESS EXCLUSIVE MODE;
--> statement-breakpoint
DELETE FROM vault_keys WHERE local_bot;
--> statement-breakpoint
ALTER TABLE vault_keys DROP COLUMN local_bot;
