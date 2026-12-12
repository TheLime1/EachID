ALTER TABLE "vault_entries" ADD COLUMN "identity_id" uuid;--> statement-breakpoint
ALTER TABLE "vault_entries" ADD COLUMN "service_key" text;--> statement-breakpoint
ALTER TABLE "identities" ADD CONSTRAINT "identities_workspace_id_id_unique" UNIQUE("workspace_id","id");--> statement-breakpoint
ALTER TABLE "vault_entries" ADD CONSTRAINT "vault_entries_workspace_id_identity_id_identities_workspace_id_id_fk" FOREIGN KEY ("workspace_id","identity_id") REFERENCES "public"."identities"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vault_entries" ADD CONSTRAINT "vault_mailbox_service" UNIQUE("workspace_id","identity_id","service_key");--> statement-breakpoint
ALTER TABLE "vault_entries" ADD CONSTRAINT "vault_account_pair" CHECK (("vault_entries"."identity_id" is null) = ("vault_entries"."service_key" is null));
