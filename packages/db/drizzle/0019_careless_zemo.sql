CREATE TABLE "initiative_label_link" (
	"initiative_id" uuid NOT NULL,
	"label_id" uuid NOT NULL,
	"workspace_id" uuid NOT NULL,
	CONSTRAINT "initiative_label_link_initiative_id_label_id_pk" PRIMARY KEY("initiative_id","label_id")
);
--> statement-breakpoint
CREATE TABLE "initiative_update" (
	"id" uuid PRIMARY KEY NOT NULL,
	"workspace_id" uuid NOT NULL,
	"initiative_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"health" "project_health" NOT NULL,
	"body" jsonb NOT NULL,
	"body_markdown" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"edited_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "initiative_update_reaction" (
	"id" uuid PRIMARY KEY NOT NULL,
	"workspace_id" uuid NOT NULL,
	"initiative_id" uuid NOT NULL,
	"update_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"emoji" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "initiative_label_link" ADD CONSTRAINT "initiative_label_link_initiative_id_initiative_id_fk" FOREIGN KEY ("initiative_id") REFERENCES "public"."initiative"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "initiative_label_link" ADD CONSTRAINT "initiative_label_link_label_id_project_label_id_fk" FOREIGN KEY ("label_id") REFERENCES "public"."project_label"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "initiative_update" ADD CONSTRAINT "initiative_update_initiative_id_initiative_id_fk" FOREIGN KEY ("initiative_id") REFERENCES "public"."initiative"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "initiative_update_reaction" ADD CONSTRAINT "initiative_update_reaction_update_id_initiative_update_id_fk" FOREIGN KEY ("update_id") REFERENCES "public"."initiative_update"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "initiative_label_link_label_idx" ON "initiative_label_link" USING btree ("label_id");--> statement-breakpoint
CREATE INDEX "initiative_update_initiative_idx" ON "initiative_update" USING btree ("initiative_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "initiative_update_reaction_uq" ON "initiative_update_reaction" USING btree ("update_id","user_id","emoji");--> statement-breakpoint
CREATE INDEX "initiative_update_reaction_initiative_idx" ON "initiative_update_reaction" USING btree ("initiative_id");