CREATE TABLE "forwarding_sources" (
	"workspace_id" uuid NOT NULL,
	"email" text NOT NULL,
	"provider" text DEFAULT 'manual' NOT NULL,
	"services" text[] DEFAULT '{}'::text[] NOT NULL,
	CONSTRAINT "forwarding_sources_workspace_id_email_unique" UNIQUE("workspace_id","email")
);
--> statement-breakpoint
CREATE TABLE "outlook_states" (
	"digest" text PRIMARY KEY NOT NULL,
	"workspace_id" uuid NOT NULL,
	"disconnect" text,
	"expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "identities" ADD COLUMN "is_forwarding" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "messages" ADD COLUMN "original_recipient" text;--> statement-breakpoint
ALTER TABLE "messages" ADD COLUMN "is_spam" boolean;--> statement-breakpoint
ALTER TABLE "forwarding_sources" ADD CONSTRAINT "forwarding_sources_workspace_id_inbox_prefixes_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."inbox_prefixes"("workspace_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "outlook_states" ADD CONSTRAINT "outlook_states_workspace_id_inbox_prefixes_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."inbox_prefixes"("workspace_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "outlook_states_expiry" ON "outlook_states" USING btree ("expires_at");--> statement-breakpoint
CREATE UNIQUE INDEX "identities_one_forward" ON "identities" USING btree ("workspace_id") WHERE "identities"."is_forwarding";
--> statement-breakpoint
-- Keep the identity ID, settings, messages and Vault links if the owner already used this address.
INSERT INTO identities (workspace_id, email, name, agent, icon, is_forwarding)
  SELECT workspace_id, prefix || '.forward@eachid.email', 'Forward', 'Forward', 'inbox', true
  FROM inbox_prefixes
ON CONFLICT (email) WHERE domain_id IS NULL
  DO UPDATE SET is_forwarding = true WHERE identities.workspace_id = excluded.workspace_id;
