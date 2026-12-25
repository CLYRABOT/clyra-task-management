CREATE TYPE "public"."team_join_policy" AS ENUM('open', 'invite');--> statement-breakpoint
CREATE TYPE "public"."team_member_role" AS ENUM('owner', 'member');--> statement-breakpoint
CREATE TYPE "public"."team_permission" AS ENUM('owners', 'members');--> statement-breakpoint
ALTER TABLE "team" ADD COLUMN "join_policy" "team_join_policy" DEFAULT 'open' NOT NULL;--> statement-breakpoint
ALTER TABLE "team" ADD COLUMN "member_manage" "team_permission" DEFAULT 'members' NOT NULL;--> statement-breakpoint
ALTER TABLE "team" ADD COLUMN "settings_manage" "team_permission" DEFAULT 'members' NOT NULL;--> statement-breakpoint
ALTER TABLE "team_member" ADD COLUMN "role" "team_member_role" DEFAULT 'member' NOT NULL;--> statement-breakpoint
-- Backfill (T1): teams don't record a creator, so each team's earliest member becomes its owner.
UPDATE "team_member" SET "role" = 'owner' WHERE "id" IN (
  SELECT DISTINCT ON ("team_id") "id" FROM "team_member" ORDER BY "team_id", "created_at", "id"
);--> statement-breakpoint
-- Private teams are invite-only (T2).
UPDATE "team" SET "join_policy" = 'invite' WHERE "private" = true;
