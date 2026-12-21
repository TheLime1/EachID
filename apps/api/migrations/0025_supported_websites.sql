CREATE TABLE website_votes (
  domain text NOT NULL,
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (domain, workspace_id)
);
--> statement-breakpoint
CREATE INDEX website_votes_recent ON website_votes (workspace_id, created_at);
--> statement-breakpoint
CREATE INDEX browser_verified_signups ON browser_jobs (vault_id)
  WHERE mode = 'cloud' AND task = 'signup' AND status = 'success'
    AND phase = 'complete' AND vault_id IS NOT NULL;
