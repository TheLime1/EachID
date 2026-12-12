ALTER TABLE "agent_allocations" ADD COLUMN "requested_color" text DEFAULT 'lime' NOT NULL;--> statement-breakpoint
ALTER TABLE "identities" ADD COLUMN "color" text DEFAULT 'lime' NOT NULL;