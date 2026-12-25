ALTER TABLE "comment" ALTER COLUMN "issue_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "comment_reaction" ALTER COLUMN "issue_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "comment" ADD COLUMN "document_id" uuid;--> statement-breakpoint
ALTER TABLE "comment" ADD COLUMN "anchor_text" text;--> statement-breakpoint
ALTER TABLE "comment_reaction" ADD COLUMN "document_id" uuid;--> statement-breakpoint
ALTER TABLE "comment" ADD CONSTRAINT "comment_document_id_document_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."document"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "comment_document_idx" ON "comment" USING btree ("document_id","created_at");--> statement-breakpoint
CREATE INDEX "comment_reaction_document_idx" ON "comment_reaction" USING btree ("document_id");--> statement-breakpoint
ALTER TABLE "comment" ADD CONSTRAINT "comment_target_ck" CHECK (num_nonnulls("comment"."issue_id", "comment"."document_id") = 1);