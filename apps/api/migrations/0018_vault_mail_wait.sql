ALTER TABLE "account_inventory" ADD COLUMN "username" text;--> statement-breakpoint
ALTER TABLE "messages" ADD COLUMN "ingested_at" timestamp with time zone DEFAULT 'epoch' NOT NULL;--> statement-breakpoint
ALTER TABLE messages ALTER COLUMN ingested_at SET DEFAULT clock_timestamp();--> statement-breakpoint
CREATE INDEX "messages_arrival" ON "messages" USING btree ("identity_id","ingested_at");