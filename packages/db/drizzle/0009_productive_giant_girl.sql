CREATE TABLE "issue_reaction" (
	"id" uuid PRIMARY KEY NOT NULL,
	"workspace_id" uuid NOT NULL,
	"issue_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"emoji" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "issue_reaction" ADD CONSTRAINT "issue_reaction_issue_id_issue_id_fk" FOREIGN KEY ("issue_id") REFERENCES "public"."issue"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "issue_reaction_uq" ON "issue_reaction" USING btree ("issue_id","user_id","emoji");--> statement-breakpoint
CREATE INDEX "issue_reaction_issue_idx" ON "issue_reaction" USING btree ("issue_id");