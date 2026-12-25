CREATE TABLE "reminder" (
	"id" uuid PRIMARY KEY NOT NULL,
	"workspace_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"issue_id" uuid,
	"document_id" uuid,
	"remind_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "reminder_target_ck" CHECK (num_nonnulls("reminder"."issue_id", "reminder"."document_id") = 1)
);
--> statement-breakpoint
ALTER TABLE "reminder" ADD CONSTRAINT "reminder_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reminder" ADD CONSTRAINT "reminder_user_id_principal_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."principal"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reminder" ADD CONSTRAINT "reminder_issue_id_issue_id_fk" FOREIGN KEY ("issue_id") REFERENCES "public"."issue"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reminder" ADD CONSTRAINT "reminder_document_id_document_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."document"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "reminder_user_idx" ON "reminder" USING btree ("workspace_id","user_id");--> statement-breakpoint
CREATE INDEX "reminder_due_idx" ON "reminder" USING btree ("remind_at");--> statement-breakpoint
CREATE INDEX "reminder_issue_idx" ON "reminder" USING btree ("issue_id") WHERE "reminder"."issue_id" is not null;--> statement-breakpoint
CREATE INDEX "reminder_document_idx" ON "reminder" USING btree ("document_id") WHERE "reminder"."document_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "reminder_target_uq" ON "reminder" USING btree ("user_id",coalesce("issue_id", "document_id"));