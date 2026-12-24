CREATE TYPE "public"."member_status" AS ENUM('active', 'suspended');--> statement-breakpoint
ALTER TABLE "user" ADD COLUMN "username" text;--> statement-breakpoint
-- Backfill: name → handle (spaces to dots, other characters dropped), else the email's local part,
-- else "user". Duplicates after the first get a short suffix from the id, so the result is unique
-- without a loop. New accounts get theirs from generateUsername at sign-up.
WITH cleaned AS (
  SELECT
    id,
    created_at,
    left(trim(BOTH '._-' FROM regexp_replace(regexp_replace(lower(trim(name)), '\s+', '.', 'g'), '[^a-z0-9._-]', '', 'g')), 26) AS from_name,
    left(trim(BOTH '._-' FROM regexp_replace(lower(split_part(email, '@', 1)), '[^a-z0-9._-]', '', 'g')), 26) AS from_email
  FROM "user"
),
based AS (
  SELECT
    id,
    created_at,
    CASE
      WHEN length(from_name) >= 2 THEN from_name
      WHEN length(from_email) >= 2 THEN from_email
      ELSE 'user'
    END AS base
  FROM cleaned
),
ranked AS (
  SELECT id, base, row_number() OVER (PARTITION BY base ORDER BY created_at, id) AS rn FROM based
)
UPDATE "user" u
SET username = CASE WHEN r.rn = 1 THEN r.base ELSE r.base || '-' || right(replace(u.id::text, '-', ''), 5) END
FROM ranked r
WHERE r.id = u.id;--> statement-breakpoint
ALTER TABLE "user" ALTER COLUMN "username" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "user" ADD CONSTRAINT "user_username_unique" UNIQUE("username");--> statement-breakpoint
ALTER TABLE "member" ADD COLUMN "status" "member_status" DEFAULT 'active' NOT NULL;--> statement-breakpoint
ALTER TABLE "member" ADD COLUMN "suspended_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "member" ADD COLUMN "suspended_by" uuid;--> statement-breakpoint
ALTER TABLE "member" ADD CONSTRAINT "member_suspended_by_user_id_fk" FOREIGN KEY ("suspended_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;
