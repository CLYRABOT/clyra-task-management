ALTER TYPE "public"."favorite_kind" ADD VALUE 'view';--> statement-breakpoint
ALTER TABLE "favorite" DROP CONSTRAINT "favorite_target_ck";--> statement-breakpoint
DROP INDEX "favorite_target_uq";--> statement-breakpoint
ALTER TABLE "favorite" ADD COLUMN "view_id" uuid;--> statement-breakpoint
ALTER TABLE "favorite" ADD CONSTRAINT "favorite_view_id_view_id_fk" FOREIGN KEY ("view_id") REFERENCES "public"."view"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "favorite_target_uq" ON "favorite" USING btree ("workspace_id","user_id","kind",coalesce("issue_id", "project_id", "initiative_id", "cycle_id", "team_id", "document_id", "view_id", '00000000-0000-0000-0000-000000000000'::uuid),coalesce("view", ''));--> statement-breakpoint
ALTER TABLE "favorite" ADD CONSTRAINT "favorite_target_ck" CHECK (num_nonnulls("favorite"."issue_id", "favorite"."project_id", "favorite"."initiative_id", "favorite"."cycle_id", "favorite"."team_id", "favorite"."document_id", "favorite"."view_id") = case when "favorite"."kind" = 'page' then 0 else 1 end);