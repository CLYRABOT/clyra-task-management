ALTER TABLE "team" ADD COLUMN "doc_link_sharing" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "team" ADD COLUMN "doc_link_sharers" "team_permission" DEFAULT 'members' NOT NULL;