ALTER TABLE "session" ADD COLUMN "login_method" text;--> statement-breakpoint
ALTER TABLE "workspace" ADD COLUMN "security" jsonb DEFAULT '{}'::jsonb NOT NULL;