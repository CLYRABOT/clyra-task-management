ALTER TABLE "comment" ADD COLUMN "resolved_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "comment" ADD COLUMN "resolved_by_id" uuid;