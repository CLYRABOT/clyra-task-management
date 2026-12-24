import { sql } from "drizzle-orm";
import {
  check,
  date,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { team, workspace } from "./workspace.ts";

const ts = (name: string) => timestamp(name, { withTimezone: true });

/** Frozen when a cycle completes, so later edits to its issues don't rewrite history. */
export type CycleStats = { scope: number; started: number; completed: number };

/**
 * A team's time-boxed iteration. Dates are calendar days in the team's time zone; `ends_on` is
 * exclusive (the next cycle starts that day). The schedule job creates and completes them.
 */
export const cycle = pgTable(
  "cycle",
  {
    id: uuid("id").primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspace.id, { onDelete: "cascade" }),
    teamId: uuid("team_id")
      .notNull()
      .references(() => team.id, { onDelete: "cascade" }),
    /** Per-team: Cycle 1, Cycle 2, … Never reused. */
    number: integer("number").notNull(),
    name: text("name"),
    description: text("description"),
    startsOn: date("starts_on", { mode: "string" }).notNull(),
    endsOn: date("ends_on", { mode: "string" }).notNull(),
    completedAt: ts("completed_at"),
    stats: jsonb("stats").$type<CycleStats>(),
    createdAt: ts("created_at").notNull().defaultNow(),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("cycle_team_number_uq").on(t.teamId, t.number),
    index("cycle_team_starts_idx").on(t.teamId, t.startsOn),
    check("cycle_dates", sql`${t.endsOn} > ${t.startsOn}`),
  ],
);
