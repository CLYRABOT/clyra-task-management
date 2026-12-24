ALTER TABLE "issue_label" ADD COLUMN "created_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "label" ADD COLUMN "description" text;--> statement-breakpoint
ALTER TABLE "label" ADD COLUMN "parent_id" uuid;--> statement-breakpoint
ALTER TABLE "label" ADD COLUMN "is_group" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "project_label" ADD COLUMN "description" text;--> statement-breakpoint
ALTER TABLE "project_label_link" ADD COLUMN "created_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "label" ADD CONSTRAINT "label_parent_id_label_id_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."label"("id") ON DELETE set null ON UPDATE no action;