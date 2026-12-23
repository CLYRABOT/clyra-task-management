ALTER TABLE "team_member" DROP CONSTRAINT "team_member_team_id_principal_id_pk";--> statement-breakpoint
ALTER TABLE "team_member" ADD COLUMN "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "team_member_team_principal_uq" ON "team_member" USING btree ("team_id","principal_id");