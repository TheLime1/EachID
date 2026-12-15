CREATE TABLE "account_inventory" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"identity_id" uuid NOT NULL,
	"service_key" text NOT NULL,
	"service" text NOT NULL,
	"method" text NOT NULL,
	"status" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "inventory_service" UNIQUE("workspace_id","identity_id","service_key"),
	CONSTRAINT "inventory_status" CHECK ("account_inventory"."status" in ('pending','active','suspended','closed')),
	CONSTRAINT "inventory_method" CHECK ("account_inventory"."method" in ('password','passwordless','sso','unknown'))
);
--> statement-breakpoint
ALTER TABLE "account_inventory" ADD CONSTRAINT "inventory_mailbox_fk" FOREIGN KEY ("workspace_id","identity_id") REFERENCES "public"."identities"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "inventory_recent" ON "account_inventory" USING btree ("workspace_id","updated_at","id");
--> statement-breakpoint
-- The previous app version may still be serving requests during deployment.
-- Install the trigger before taking the backfill snapshot. Include Cloud and
-- manual saves in the same transaction as the encrypted credential.
CREATE FUNCTION inventory_on_login() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO account_inventory(workspace_id, identity_id, service_key, service, method, status, created_at)
  VALUES (NEW.workspace_id, NEW.identity_id, NEW.service_key, NEW.label, 'password', 'active', NEW.created_at)
  ON CONFLICT ON CONSTRAINT inventory_service DO UPDATE
    SET status = 'active', method = 'password', updated_at = now()
    WHERE account_inventory.status = 'pending';
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER inventory_login AFTER INSERT ON vault_entries
FOR EACH ROW WHEN (NEW.identity_id IS NOT NULL) EXECUTE FUNCTION inventory_on_login();
--> statement-breakpoint
INSERT INTO account_inventory(workspace_id, identity_id, service_key, service, method, status, created_at, updated_at)
SELECT workspace_id, identity_id, service_key, label, 'password', 'active', created_at, created_at
FROM vault_entries WHERE identity_id IS NOT NULL
ON CONFLICT ON CONSTRAINT inventory_service DO NOTHING;
