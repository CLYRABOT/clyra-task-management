ALTER TYPE "public"."notification_type" ADD VALUE 'issue_sla_high_risk';--> statement-breakpoint
ALTER TYPE "public"."notification_type" ADD VALUE 'issue_sla_breached';--> statement-breakpoint
ALTER TABLE "issue" ADD COLUMN "sla_rule_id" uuid;--> statement-breakpoint
ALTER TABLE "issue" ADD COLUMN "sla_started_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "issue" ADD COLUMN "sla_breaches_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "issue" ADD COLUMN "sla_notified" smallint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "workspace" ADD COLUMN "sla_rules" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
CREATE INDEX "issue_sla_breaches_idx" ON "issue" USING btree ("sla_breaches_at") WHERE "issue"."sla_breaches_at" is not null;