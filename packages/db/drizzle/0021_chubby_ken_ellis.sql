CREATE TYPE "public"."subscription_reason" AS ENUM('creator', 'assignee', 'mentioned', 'commenter', 'lead', 'manual');--> statement-breakpoint
CREATE TABLE "subscription" (
	"id" uuid PRIMARY KEY NOT NULL,
	"workspace_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"issue_id" uuid,
	"project_id" uuid,
	"initiative_id" uuid,
	"reason" "subscription_reason" NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "subscription_target_ck" CHECK (num_nonnulls("subscription"."issue_id", "subscription"."project_id", "subscription"."initiative_id") = 1)
);
--> statement-breakpoint
CREATE TABLE "team_notification_setting" (
	"id" uuid PRIMARY KEY NOT NULL,
	"workspace_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"team_id" uuid NOT NULL,
	"issue_added" boolean DEFAULT false NOT NULL,
	"issue_done" boolean DEFAULT false NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "subscription" ADD CONSTRAINT "subscription_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subscription" ADD CONSTRAINT "subscription_user_id_principal_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."principal"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subscription" ADD CONSTRAINT "subscription_issue_id_issue_id_fk" FOREIGN KEY ("issue_id") REFERENCES "public"."issue"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subscription" ADD CONSTRAINT "subscription_project_id_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."project"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subscription" ADD CONSTRAINT "subscription_initiative_id_initiative_id_fk" FOREIGN KEY ("initiative_id") REFERENCES "public"."initiative"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "team_notification_setting" ADD CONSTRAINT "team_notification_setting_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "team_notification_setting" ADD CONSTRAINT "team_notification_setting_user_id_principal_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."principal"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "team_notification_setting" ADD CONSTRAINT "team_notification_setting_team_id_team_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."team"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "subscription_user_idx" ON "subscription" USING btree ("workspace_id","user_id");--> statement-breakpoint
CREATE INDEX "subscription_issue_idx" ON "subscription" USING btree ("issue_id") WHERE "subscription"."issue_id" is not null;--> statement-breakpoint
CREATE INDEX "subscription_project_idx" ON "subscription" USING btree ("project_id") WHERE "subscription"."project_id" is not null;--> statement-breakpoint
CREATE INDEX "subscription_initiative_idx" ON "subscription" USING btree ("initiative_id") WHERE "subscription"."initiative_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "subscription_target_uq" ON "subscription" USING btree ("user_id",coalesce("issue_id", "project_id", "initiative_id"));--> statement-breakpoint
CREATE UNIQUE INDEX "team_notification_setting_uq" ON "team_notification_setting" USING btree ("user_id","team_id");--> statement-breakpoint
CREATE INDEX "team_notification_setting_team_idx" ON "team_notification_setting" USING btree ("team_id");