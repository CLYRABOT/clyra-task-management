CREATE TYPE "public"."initiative_status" AS ENUM('proposed', 'planned', 'active', 'completed', 'canceled');--> statement-breakpoint
CREATE TABLE "initiative" (
	"id" uuid PRIMARY KEY NOT NULL,
	"workspace_id" uuid NOT NULL,
	"number" integer NOT NULL,
	"name" text NOT NULL,
	"summary" text,
	"description" text,
	"icon" text,
	"color" text,
	"status" "initiative_status" DEFAULT 'planned' NOT NULL,
	"priority" smallint DEFAULT 0 NOT NULL,
	"owner_id" uuid,
	"creator_id" uuid,
	"target_date" date,
	"target_date_resolution" date_resolution,
	"sort_order" double precision DEFAULT 0 NOT NULL,
	"started_at" timestamp with time zone,
	"completed_at" timestamp with time zone,
	"canceled_at" timestamp with time zone,
	"deleted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "initiative_target_resolution" CHECK (("initiative"."target_date" is null) = ("initiative"."target_date_resolution" is null))
);
--> statement-breakpoint
CREATE TABLE "initiative_parent" (
	"id" uuid PRIMARY KEY NOT NULL,
	"workspace_id" uuid NOT NULL,
	"initiative_id" uuid NOT NULL,
	"parent_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "initiative_parent_not_self" CHECK ("initiative_parent"."initiative_id" <> "initiative_parent"."parent_id")
);
--> statement-breakpoint
CREATE TABLE "initiative_project" (
	"id" uuid PRIMARY KEY NOT NULL,
	"workspace_id" uuid NOT NULL,
	"initiative_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "workspace" ADD COLUMN "initiative_seq" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "initiative" ADD CONSTRAINT "initiative_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "initiative" ADD CONSTRAINT "initiative_owner_id_principal_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."principal"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "initiative" ADD CONSTRAINT "initiative_creator_id_principal_id_fk" FOREIGN KEY ("creator_id") REFERENCES "public"."principal"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "initiative_parent" ADD CONSTRAINT "initiative_parent_initiative_id_initiative_id_fk" FOREIGN KEY ("initiative_id") REFERENCES "public"."initiative"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "initiative_parent" ADD CONSTRAINT "initiative_parent_parent_id_initiative_id_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."initiative"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "initiative_project" ADD CONSTRAINT "initiative_project_initiative_id_initiative_id_fk" FOREIGN KEY ("initiative_id") REFERENCES "public"."initiative"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "initiative_project" ADD CONSTRAINT "initiative_project_project_id_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."project"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "initiative_workspace_number_uq" ON "initiative" USING btree ("workspace_id","number");--> statement-breakpoint
CREATE UNIQUE INDEX "initiative_workspace_name_uq" ON "initiative" USING btree ("workspace_id",lower("name")) WHERE "initiative"."deleted_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "initiative_parent_uq" ON "initiative_parent" USING btree ("initiative_id","parent_id");--> statement-breakpoint
CREATE INDEX "initiative_parent_parent_idx" ON "initiative_parent" USING btree ("parent_id");--> statement-breakpoint
CREATE UNIQUE INDEX "initiative_project_uq" ON "initiative_project" USING btree ("initiative_id","project_id");--> statement-breakpoint
CREATE INDEX "initiative_project_project_idx" ON "initiative_project" USING btree ("project_id");