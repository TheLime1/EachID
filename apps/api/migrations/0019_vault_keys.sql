CREATE TABLE "vault_keys" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"name" text NOT NULL,
	"digest" text NOT NULL,
	"suffix" text NOT NULL,
	"reveal" boolean DEFAULT false NOT NULL,
	"save" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"last_used_at" timestamp with time zone,
	CONSTRAINT "vault_keys_digest_unique" UNIQUE("digest")
);
--> statement-breakpoint
ALTER TABLE "vault_keys" ADD CONSTRAINT "vault_keys_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "vault_keys_workspace" ON "vault_keys" USING btree ("workspace_id");