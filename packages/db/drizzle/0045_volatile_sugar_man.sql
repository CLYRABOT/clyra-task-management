ALTER TYPE "public"."notification_type" ADD VALUE 'document_comment';--> statement-breakpoint
ALTER TYPE "public"."notification_type" ADD VALUE 'document_comment_reply';--> statement-breakpoint
ALTER TYPE "public"."notification_type" ADD VALUE 'document_mentioned';--> statement-breakpoint
ALTER TYPE "public"."notification_type" ADD VALUE 'document_shared';--> statement-breakpoint
ALTER TYPE "public"."notification_type" ADD VALUE 'document_changed';--> statement-breakpoint
ALTER TABLE "document" ADD COLUMN "change_chars" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "document" ADD COLUMN "change_notified_at" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "notification_document_idx" ON "notification" USING btree ("document_id") WHERE "notification"."document_id" is not null;