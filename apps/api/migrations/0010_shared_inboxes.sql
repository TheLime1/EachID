CREATE TABLE "inbox_prefixes" (
	"workspace_id" uuid PRIMARY KEY NOT NULL,
	"prefix" text NOT NULL,
	CONSTRAINT "inbox_prefixes_prefix_unique" UNIQUE("prefix")
);
--> statement-breakpoint
ALTER TABLE "identities" DROP CONSTRAINT "identities_managed_address";--> statement-breakpoint
ALTER TABLE "inbox_prefixes" ADD CONSTRAINT "inbox_prefixes_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "identities_managed_email" ON "identities" USING btree ("email") WHERE "identities"."domain_id" is null;--> statement-breakpoint
ALTER TABLE "identities" ADD CONSTRAINT "identities_managed_address" CHECK ("identities"."domain_id" is not null or "identities"."email" = 'agent+' || "identities"."id"::text || '@inbox.eachid.dev' or "identities"."email" ~ '^[a-z0-9_-]+[.][a-z0-9._-]+@eachid[.]email$');