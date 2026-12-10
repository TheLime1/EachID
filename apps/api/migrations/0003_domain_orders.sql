CREATE TABLE "domain_orders" (
	"id" uuid PRIMARY KEY NOT NULL,
	"workspace_id" uuid NOT NULL,
	"request_key" uuid NOT NULL,
	"domain" text NOT NULL,
	"wholesale_cents" integer NOT NULL,
	"retail_cents" integer NOT NULL,
	"terms_version" text NOT NULL,
	"status" text DEFAULT 'creating_checkout' NOT NULL,
	"checkout_id" text,
	"checkout_url" text,
	"variant_id" text,
	"payment_id" text,
	"contact_id" text,
	"lease_until" timestamp with time zone,
	"locked_domain" text,
	"registrar_cents" integer,
	"review_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"wrapped_key" text NOT NULL,
	"wrap_iv" text NOT NULL,
	"ciphertext" text NOT NULL,
	"data_iv" text NOT NULL,
	CONSTRAINT "domain_orders_checkout_id_unique" UNIQUE("checkout_id"),
	CONSTRAINT "domain_orders_payment_id_unique" UNIQUE("payment_id"),
	CONSTRAINT "domain_orders_locked_domain_unique" UNIQUE("locked_domain"),
	CONSTRAINT "domain_orders_workspace_id_request_key_unique" UNIQUE("workspace_id","request_key")
);
--> statement-breakpoint
ALTER TABLE "domain_orders" ADD CONSTRAINT "domain_orders_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "domain_orders_workspace" ON "domain_orders" USING btree ("workspace_id");