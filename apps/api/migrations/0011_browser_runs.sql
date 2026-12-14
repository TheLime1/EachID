CREATE TABLE "browser_jobs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"request_key" uuid NOT NULL,
	"identity_id" uuid NOT NULL,
	"email" text NOT NULL,
	"mode" text NOT NULL,
	"task" text NOT NULL,
	"target" text NOT NULL,
	"status" text NOT NULL,
	"phase" text NOT NULL,
	"reason" text,
	"retries" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"started_at" timestamp with time zone,
	"ended_at" timestamp with time zone,
	"phase_at" timestamp with time zone,
	"timings" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"meter" jsonb NOT NULL,
	"lease" uuid,
	"lease_until" timestamp with time zone,
	"grant_hash" text,
	"expires_at" timestamp with time zone,
	"password_hash" text,
	"code_hash" text,
	"code_until" timestamp with time zone,
	"vault_id" uuid,
	"sessions" jsonb DEFAULT '[]'::jsonb NOT NULL,
	CONSTRAINT "browser_jobs_workspace_id_request_key_unique" UNIQUE("workspace_id","request_key")
);
--> statement-breakpoint
CREATE TABLE "inbox_batches" (
	"workspace_id" uuid NOT NULL,
	"key" uuid NOT NULL,
	"request" text NOT NULL,
	"results" jsonb NOT NULL,
	CONSTRAINT "inbox_batches_workspace_id_key_unique" UNIQUE("workspace_id","key")
);
--> statement-breakpoint
ALTER TABLE "workspaces" ADD COLUMN "default_domain" text;--> statement-breakpoint
ALTER TABLE "workspaces" ADD COLUMN "automatic_inbox" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "browser_jobs" ADD CONSTRAINT "browser_jobs_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inbox_batches" ADD CONSTRAINT "inbox_batches_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "browser_queue" ON "browser_jobs" USING btree ("status","created_at");--> statement-breakpoint
CREATE INDEX "browser_history" ON "browser_jobs" USING btree ("workspace_id","created_at");