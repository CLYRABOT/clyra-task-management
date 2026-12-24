ALTER TABLE "comment" ADD COLUMN "search_vector" "tsvector" GENERATED ALWAYS AS (to_tsvector('simple', coalesce(body_markdown, ''))) STORED;--> statement-breakpoint
ALTER TABLE "issue" ADD COLUMN "search_vector" "tsvector" GENERATED ALWAYS AS (setweight(to_tsvector('simple', coalesce(title, '')), 'A') || setweight(to_tsvector('simple', coalesce(description, '')), 'B')) STORED;--> statement-breakpoint
CREATE INDEX "comment_search_idx" ON "comment" USING gin ("search_vector");--> statement-breakpoint
CREATE INDEX "issue_search_idx" ON "issue" USING gin ("search_vector");