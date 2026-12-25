CREATE TYPE "public"."team_sub_access" AS ENUM('restricted', 'private');--> statement-breakpoint
ALTER TABLE "team" ADD COLUMN "sub_access" "team_sub_access" DEFAULT 'private' NOT NULL;