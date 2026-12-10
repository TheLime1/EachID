CREATE TABLE "agent_allocations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"request_key" uuid,
	"requested_name" text NOT NULL,
	CONSTRAINT "agent_allocations_workspace_id_request_key_unique" UNIQUE("workspace_id","request_key")
);
--> statement-breakpoint
ALTER TABLE "identities" ALTER COLUMN "domain_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "workspaces" ALTER COLUMN "clerk_organization_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "workspaces" ADD COLUMN "clerk_user_id" text;--> statement-breakpoint
ALTER TABLE "agent_allocations" ADD CONSTRAINT "agent_allocations_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "identities_email" ON "identities" USING btree ("email");--> statement-breakpoint
ALTER TABLE "workspaces" ADD CONSTRAINT "workspaces_clerk_user_id_unique" UNIQUE("clerk_user_id");--> statement-breakpoint
ALTER TABLE "identities" ADD CONSTRAINT "identities_managed_address" CHECK ("identities"."domain_id" is not null or "identities"."email" = 'agent+' || "identities"."id"::text || '@inbox.eachid.dev');--> statement-breakpoint
ALTER TABLE "workspaces" ADD CONSTRAINT "workspaces_one_owner" CHECK (num_nonnulls("workspaces"."clerk_user_id", "workspaces"."clerk_organization_id") = 1);
--> statement-breakpoint
-- Older API replicas may still run briefly during a rolling deployment. Preserve existing
-- custom identities on the managed domain, but prevent them from allocating new names.
CREATE FUNCTION eachid_reserve_managed_domain() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.domain_id IS NOT NULL AND lower(split_part(NEW.email, '@', 2)) = 'inbox.eachid.dev' THEN
    RAISE EXCEPTION 'reserved managed inbox domain' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER identities_reserve_managed_domain
BEFORE INSERT OR UPDATE OF email, domain_id ON identities
FOR EACH ROW EXECUTE FUNCTION eachid_reserve_managed_domain();
