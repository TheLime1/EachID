ALTER TABLE "account_inventory" DROP CONSTRAINT "inventory_service";--> statement-breakpoint
ALTER TABLE "vault_entries" DROP CONSTRAINT "vault_mailbox_service";--> statement-breakpoint
ALTER TABLE "forwarding_sources" ADD COLUMN "test_id" uuid;--> statement-breakpoint
ALTER TABLE "forwarding_sources" ADD COLUMN "test_started_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "forwarding_sources" ADD COLUMN "tested_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "account_inventory" ADD COLUMN "slot" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "account_inventory" ADD COLUMN "login_email" text;--> statement-breakpoint
ALTER TABLE "account_inventory" ADD COLUMN "account_label" text;--> statement-breakpoint
ALTER TABLE "vault_entries" ADD COLUMN "slot" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "account_inventory" ADD CONSTRAINT "inventory_service" UNIQUE("workspace_id","identity_id","service_key","slot");--> statement-breakpoint
ALTER TABLE "vault_entries" ADD CONSTRAINT "vault_mailbox_service" UNIQUE("workspace_id","identity_id","service_key","slot");
--> statement-breakpoint
-- Preserve existing row IDs, including pending registrations and encrypted logins.
UPDATE account_inventory a SET login_email = lower(a.username)
FROM identities i WHERE i.workspace_id = a.workspace_id AND i.id = a.identity_id
  AND i.is_forwarding AND a.username ~ '^[^@[:space:]]+@[^@[:space:]]+[.][^@[:space:]]+$';
--> statement-breakpoint
-- All ordinary mailboxes must use the same empty slot, even for direct SQL writes.
CREATE FUNCTION guard_forward_slot() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.slot <> '' AND NOT EXISTS (
    SELECT FROM identities WHERE workspace_id = NEW.workspace_id AND id = NEW.identity_id AND is_forwarding
  ) THEN
    RAISE EXCEPTION 'Additional accounts require the Forward mailbox' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER inventory_forward_slot BEFORE INSERT OR UPDATE OF workspace_id, identity_id, slot
ON account_inventory FOR EACH ROW EXECUTE FUNCTION guard_forward_slot();
--> statement-breakpoint
CREATE TRIGGER vault_forward_slot BEFORE INSERT OR UPDATE OF workspace_id, identity_id, slot
ON vault_entries FOR EACH ROW EXECUTE FUNCTION guard_forward_slot();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION inventory_on_login() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO account_inventory(workspace_id, identity_id, service_key, slot, service, method, status, created_at)
  VALUES (NEW.workspace_id, NEW.identity_id, NEW.service_key, NEW.slot, NEW.label, 'password', 'active', NEW.created_at)
  ON CONFLICT ON CONSTRAINT inventory_service DO UPDATE
    SET status = 'active', method = 'password', updated_at = now()
    WHERE account_inventory.status = 'pending';
  RETURN NEW;
END;
$$;
