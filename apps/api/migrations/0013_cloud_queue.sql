ALTER TABLE "browser_jobs" ADD COLUMN "queued_at" timestamp with time zone;--> statement-breakpoint
UPDATE "browser_jobs" SET "queued_at" = "created_at" WHERE "mode" = 'cloud' AND "status" = 'queued';--> statement-breakpoint
CREATE INDEX "browser_cloud_waiting" ON "browser_jobs" USING btree ("workspace_id","queued_at","id") WHERE "browser_jobs"."mode" = 'cloud' and "browser_jobs"."status" = 'queued';--> statement-breakpoint
CREATE INDEX "browser_cloud_slots" ON "browser_jobs" USING btree ("lease_until") WHERE "browser_jobs"."mode" = 'cloud' and "browser_jobs"."lease_until" is not null;
