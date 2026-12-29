CREATE TABLE "browser_keys" (
  "workspace_id" uuid PRIMARY KEY REFERENCES "workspaces" ("id") ON DELETE CASCADE,
  "id" uuid NOT NULL UNIQUE,
  "wrapped_key" text NOT NULL,
  "wrap_iv" text NOT NULL,
  "ciphertext" text NOT NULL,
  "data_iv" text NOT NULL
);
--> statement-breakpoint
-- Keep the version on old jobs even when the workspace removes its key.
ALTER TABLE "browser_jobs" ADD COLUMN "browser_key_id" uuid;
--> statement-breakpoint
ALTER TABLE "workspaces" DROP COLUMN IF EXISTS "whop_user_id";
