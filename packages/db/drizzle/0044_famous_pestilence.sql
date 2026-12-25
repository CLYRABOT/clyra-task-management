CREATE TYPE "public"."document_container" AS ENUM('personal', 'workspace', 'team', 'project', 'initiative', 'issue');--> statement-breakpoint
CREATE TYPE "public"."document_link_access" AS ENUM('none', 'view', 'edit');--> statement-breakpoint
CREATE TYPE "public"."document_member_role" AS ENUM('editor', 'viewer');--> statement-breakpoint
CREATE TYPE "public"."document_public_access" AS ENUM('none', 'view');--> statement-breakpoint
ALTER TYPE "public"."favorite_kind" ADD VALUE 'document';--> statement-breakpoint
CREATE TABLE "document" (
	"id" uuid PRIMARY KEY NOT NULL,
	"workspace_id" uuid NOT NULL,
	"title" text DEFAULT '' NOT NULL,
	"icon" text,
	"parent_id" uuid,
	"root_id" uuid NOT NULL,
	"depth" integer DEFAULT 1 NOT NULL,
	"sort_order" double precision DEFAULT 0 NOT NULL,
	"container" "document_container" NOT NULL,
	"team_id" uuid,
	"project_id" uuid,
	"initiative_id" uuid,
	"issue_id" uuid,
	"owner_id" uuid NOT NULL,
	"link_access" "document_link_access" DEFAULT 'none' NOT NULL,
	"public_access" "document_public_access" DEFAULT 'none' NOT NULL,
	"published_at" timestamp with time zone,
	"published_by" uuid,
	"creator_id" uuid,
	"content_md" text,
	"last_edited_at" timestamp with time zone,
	"last_edited_by" uuid,
	"deleted_at" timestamp with time zone,
	"deleted_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "document_depth_ck" CHECK ("document"."depth" between 1 and 5),
	CONSTRAINT "document_container_ck" CHECK ((case "document"."container"
        when 'team' then "document"."team_id" is not null
        when 'project' then "document"."project_id" is not null
        when 'initiative' then "document"."initiative_id" is not null
        when 'issue' then "document"."issue_id" is not null
        else true end)
      and num_nonnulls("document"."team_id", "document"."project_id", "document"."initiative_id", "document"."issue_id") <= 1)
);
--> statement-breakpoint
CREATE TABLE "document_member" (
	"id" uuid PRIMARY KEY NOT NULL,
	"workspace_id" uuid NOT NULL,
	"document_id" uuid NOT NULL,
	"principal_id" uuid NOT NULL,
	"role" "document_member_role" DEFAULT 'editor' NOT NULL,
	"added_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "document_pin" (
	"id" uuid PRIMARY KEY NOT NULL,
	"workspace_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"document_id" uuid NOT NULL,
	"sort_order" double precision DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "document_view" (
	"id" uuid PRIMARY KEY NOT NULL,
	"workspace_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"document_id" uuid NOT NULL,
	"viewed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"via_link" boolean DEFAULT false NOT NULL
);
--> statement-breakpoint
ALTER TABLE "subscription" DROP CONSTRAINT "subscription_target_ck";--> statement-breakpoint
ALTER TABLE "favorite" DROP CONSTRAINT "favorite_target_ck";--> statement-breakpoint
DROP INDEX "subscription_target_uq";--> statement-breakpoint
DROP INDEX "favorite_target_uq";--> statement-breakpoint
ALTER TABLE "notification" ADD COLUMN "document_id" uuid;--> statement-breakpoint
ALTER TABLE "subscription" ADD COLUMN "document_id" uuid;--> statement-breakpoint
ALTER TABLE "favorite" ADD COLUMN "document_id" uuid;--> statement-breakpoint
ALTER TABLE "document" ADD CONSTRAINT "document_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document" ADD CONSTRAINT "document_parent_id_document_id_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."document"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document" ADD CONSTRAINT "document_team_id_team_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."team"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document" ADD CONSTRAINT "document_project_id_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."project"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document" ADD CONSTRAINT "document_initiative_id_initiative_id_fk" FOREIGN KEY ("initiative_id") REFERENCES "public"."initiative"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document" ADD CONSTRAINT "document_issue_id_issue_id_fk" FOREIGN KEY ("issue_id") REFERENCES "public"."issue"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document" ADD CONSTRAINT "document_owner_id_principal_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."principal"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document" ADD CONSTRAINT "document_published_by_principal_id_fk" FOREIGN KEY ("published_by") REFERENCES "public"."principal"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document" ADD CONSTRAINT "document_creator_id_principal_id_fk" FOREIGN KEY ("creator_id") REFERENCES "public"."principal"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document" ADD CONSTRAINT "document_last_edited_by_principal_id_fk" FOREIGN KEY ("last_edited_by") REFERENCES "public"."principal"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document" ADD CONSTRAINT "document_deleted_by_principal_id_fk" FOREIGN KEY ("deleted_by") REFERENCES "public"."principal"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_member" ADD CONSTRAINT "document_member_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_member" ADD CONSTRAINT "document_member_document_id_document_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."document"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_member" ADD CONSTRAINT "document_member_principal_id_principal_id_fk" FOREIGN KEY ("principal_id") REFERENCES "public"."principal"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_member" ADD CONSTRAINT "document_member_added_by_principal_id_fk" FOREIGN KEY ("added_by") REFERENCES "public"."principal"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_pin" ADD CONSTRAINT "document_pin_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_pin" ADD CONSTRAINT "document_pin_user_id_principal_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."principal"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_pin" ADD CONSTRAINT "document_pin_document_id_document_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."document"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_view" ADD CONSTRAINT "document_view_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_view" ADD CONSTRAINT "document_view_user_id_principal_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."principal"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_view" ADD CONSTRAINT "document_view_document_id_document_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."document"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "document_workspace_idx" ON "document" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "document_root_idx" ON "document" USING btree ("root_id");--> statement-breakpoint
CREATE INDEX "document_parent_idx" ON "document" USING btree ("parent_id");--> statement-breakpoint
CREATE INDEX "document_team_idx" ON "document" USING btree ("team_id") WHERE "document"."team_id" is not null;--> statement-breakpoint
CREATE INDEX "document_project_idx" ON "document" USING btree ("project_id") WHERE "document"."project_id" is not null;--> statement-breakpoint
CREATE INDEX "document_initiative_idx" ON "document" USING btree ("initiative_id") WHERE "document"."initiative_id" is not null;--> statement-breakpoint
CREATE INDEX "document_issue_idx" ON "document" USING btree ("issue_id") WHERE "document"."issue_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "document_member_uq" ON "document_member" USING btree ("document_id","principal_id");--> statement-breakpoint
CREATE INDEX "document_member_principal_idx" ON "document_member" USING btree ("principal_id");--> statement-breakpoint
CREATE UNIQUE INDEX "document_pin_uq" ON "document_pin" USING btree ("user_id","document_id");--> statement-breakpoint
CREATE UNIQUE INDEX "document_view_uq" ON "document_view" USING btree ("user_id","document_id");--> statement-breakpoint
CREATE INDEX "document_view_document_idx" ON "document_view" USING btree ("document_id");--> statement-breakpoint
ALTER TABLE "notification" ADD CONSTRAINT "notification_document_id_document_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."document"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subscription" ADD CONSTRAINT "subscription_document_id_document_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."document"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "favorite" ADD CONSTRAINT "favorite_document_id_document_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."document"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "subscription_document_idx" ON "subscription" USING btree ("document_id") WHERE "subscription"."document_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "subscription_target_uq" ON "subscription" USING btree ("user_id",coalesce("issue_id", "project_id", "initiative_id", "document_id"));--> statement-breakpoint
CREATE UNIQUE INDEX "favorite_target_uq" ON "favorite" USING btree ("workspace_id","user_id","kind",coalesce("issue_id", "project_id", "initiative_id", "cycle_id", "team_id", "document_id", '00000000-0000-0000-0000-000000000000'::uuid),coalesce("view", ''));--> statement-breakpoint
ALTER TABLE "subscription" ADD CONSTRAINT "subscription_target_ck" CHECK (num_nonnulls("subscription"."issue_id", "subscription"."project_id", "subscription"."initiative_id", "subscription"."document_id") = 1);--> statement-breakpoint
ALTER TABLE "favorite" ADD CONSTRAINT "favorite_target_ck" CHECK (num_nonnulls("favorite"."issue_id", "favorite"."project_id", "favorite"."initiative_id", "favorite"."cycle_id", "favorite"."team_id", "favorite"."document_id") = case when "favorite"."kind" = 'page' then 0 else 1 end);