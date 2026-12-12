ALTER TABLE "domains" ADD COLUMN "route_key" text DEFAULT left(md5(gen_random_uuid()::text), 16) NOT NULL;--> statement-breakpoint
ALTER TABLE "domains" ADD COLUMN "routing_verified_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "domains" ADD CONSTRAINT "domains_route_key_unique" UNIQUE("route_key");