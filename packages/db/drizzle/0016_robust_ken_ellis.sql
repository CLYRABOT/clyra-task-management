ALTER TABLE "team" ADD COLUMN "auto_close_parent" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "team" ADD COLUMN "auto_close_children" boolean DEFAULT false NOT NULL;