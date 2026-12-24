CREATE INDEX "notification_workspace_idx" ON "notification" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "notification_comment_idx" ON "notification" USING btree ("comment_id") WHERE "notification"."comment_id" is not null;--> statement-breakpoint
CREATE INDEX "notification_project_idx" ON "notification" USING btree ("project_id") WHERE "notification"."project_id" is not null;--> statement-breakpoint
CREATE INDEX "notification_initiative_idx" ON "notification" USING btree ("initiative_id") WHERE "notification"."initiative_id" is not null;--> statement-breakpoint
CREATE INDEX "notification_project_update_idx" ON "notification" USING btree ("project_update_id") WHERE "notification"."project_update_id" is not null;--> statement-breakpoint
CREATE INDEX "notification_initiative_update_idx" ON "notification" USING btree ("initiative_update_id") WHERE "notification"."initiative_update_id" is not null;--> statement-breakpoint
CREATE INDEX "notification_created_idx" ON "notification" USING btree ("created_at");