CREATE TYPE "public"."rich_doc_version_kind" AS ENUM('auto', 'restore', 'import');--> statement-breakpoint
CREATE TABLE "rich_doc_version" (
	"id" uuid PRIMARY KEY NOT NULL,
	"workspace_id" uuid NOT NULL,
	"name" text NOT NULL,
	"document_id" uuid NOT NULL,
	"state" "bytea" NOT NULL,
	"kind" "rich_doc_version_kind" DEFAULT 'auto' NOT NULL,
	"author_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "document" ADD COLUMN "version_pending_since" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "document" ADD COLUMN "version_authors" uuid[] DEFAULT '{}'::uuid[] NOT NULL;--> statement-breakpoint
ALTER TABLE "rich_doc_version" ADD CONSTRAINT "rich_doc_version_document_id_document_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."document"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "rich_doc_version_document_idx" ON "rich_doc_version" USING btree ("document_id","created_at");