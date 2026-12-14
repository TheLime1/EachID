ALTER TABLE "workspaces" ADD COLUMN "whop_user_id" text;--> statement-breakpoint
ALTER TABLE "workspaces" ADD CONSTRAINT "workspaces_whop_user_id_unique" UNIQUE("whop_user_id");