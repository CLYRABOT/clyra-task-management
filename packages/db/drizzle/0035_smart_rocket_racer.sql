CREATE TYPE "public"."team_resource_kind" AS ENUM('link', 'issue', 'project');--> statement-breakpoint
CREATE TABLE "team_resource" (
	"id" uuid PRIMARY KEY NOT NULL,
	"workspace_id" uuid NOT NULL,
	"team_id" uuid NOT NULL,
	"kind" "team_resource_kind" NOT NULL,
	"url" text,
	"title" text,
	"target_id" uuid,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "team" ADD COLUMN "description" text;--> statement-breakpoint
ALTER TABLE "team_resource" ADD CONSTRAINT "team_resource_team_id_team_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."team"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "team_resource" ADD CONSTRAINT "team_resource_created_by_principal_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."principal"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "team_resource_team_idx" ON "team_resource" USING btree ("team_id");--> statement-breakpoint
CREATE UNIQUE INDEX "team_resource_target_uq" ON "team_resource" USING btree ("team_id","target_id");