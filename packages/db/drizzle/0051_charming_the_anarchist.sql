CREATE TYPE "public"."view_kind" AS ENUM('issue', 'project', 'initiative');--> statement-breakpoint
CREATE TYPE "public"."view_scope" AS ENUM('personal', 'team', 'workspace');--> statement-breakpoint
CREATE TABLE "view" (
	"id" uuid PRIMARY KEY NOT NULL,
	"workspace_id" uuid NOT NULL,
	"kind" "view_kind" NOT NULL,
	"scope" "view_scope" NOT NULL,
	"team_id" uuid,
	"owner_id" uuid,
	"creator_id" uuid,
	"name" text NOT NULL,
	"description" text,
	"icon" text,
	"color" text,
	"filter" jsonb NOT NULL,
	"display" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"sort_order" double precision NOT NULL,
	"deleted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "view_team_scope" CHECK (("view"."scope" = 'team') = ("view"."team_id" is not null)),
	CONSTRAINT "view_personal_owner" CHECK ("view"."scope" <> 'personal' or "view"."owner_id" is not null)
);
--> statement-breakpoint
CREATE TABLE "view_subscription" (
	"id" uuid PRIMARY KEY NOT NULL,
	"workspace_id" uuid NOT NULL,
	"view_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"on_added" boolean DEFAULT true NOT NULL,
	"on_done" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "view" ADD CONSTRAINT "view_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "view" ADD CONSTRAINT "view_team_id_team_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."team"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "view" ADD CONSTRAINT "view_owner_id_principal_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."principal"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "view" ADD CONSTRAINT "view_creator_id_principal_id_fk" FOREIGN KEY ("creator_id") REFERENCES "public"."principal"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "view_subscription" ADD CONSTRAINT "view_subscription_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "view_subscription" ADD CONSTRAINT "view_subscription_view_id_view_id_fk" FOREIGN KEY ("view_id") REFERENCES "public"."view"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "view_subscription" ADD CONSTRAINT "view_subscription_user_id_principal_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."principal"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "view_workspace_scope_idx" ON "view" USING btree ("workspace_id","scope");--> statement-breakpoint
CREATE INDEX "view_team_idx" ON "view" USING btree ("team_id");--> statement-breakpoint
CREATE INDEX "view_owner_idx" ON "view" USING btree ("owner_id");--> statement-breakpoint
CREATE UNIQUE INDEX "view_subscription_unique" ON "view_subscription" USING btree ("view_id","user_id");--> statement-breakpoint
CREATE INDEX "view_subscription_user_idx" ON "view_subscription" USING btree ("workspace_id","user_id");