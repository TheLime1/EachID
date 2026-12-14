ALTER TABLE "agent_allocations" ADD COLUMN "requested_icon" text;--> statement-breakpoint
ALTER TABLE "identities" ADD COLUMN "icon" text DEFAULT 'bot' NOT NULL;--> statement-breakpoint
ALTER TABLE "messages" ADD COLUMN "read_at" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "identities_directory" ON "identities" USING btree ("workspace_id","name","id");--> statement-breakpoint
CREATE INDEX "messages_unread" ON "messages" USING btree ("received_at","id") WHERE "messages"."read_at" is null;--> statement-breakpoint
CREATE INDEX "messages_mailbox_time" ON "messages" USING btree ("identity_id","received_at","id");--> statement-breakpoint
CREATE INDEX "messages_time" ON "messages" USING btree ("received_at","id");--> statement-breakpoint
CREATE INDEX "vault_directory" ON "vault_entries" USING btree ("workspace_id","created_at","id");