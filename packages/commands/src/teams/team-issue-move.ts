/**
 * Move all of a team's issues to another team (Batch 3 T12). The command records the run and
 * hands it to a job; the job moves issues one by one through updateIssue, as the person who
 * asked, so every move gets a new identifier plus an alias, statuses mapped by type and team
 * labels by name, exactly like moving a single issue.
 */
import { type Database, schema } from "@clyra/db";
import { newId } from "@clyra/domain";
import { and, eq, isNull, lte, notInArray, sql, TransactionRollbackError } from "drizzle-orm";
import { z } from "zod";
import { audit } from "../audit/index.ts";
import { updateIssue } from "../issues/index.ts";
import type { CommandContext } from "../shared/context.ts";
import { CommandError } from "../shared/errors.ts";
import { emit } from "../shared/outbox.ts";
import { authorize, loadActor } from "../shared/policy.ts";
import { parse } from "../shared/validate.ts";

export type TeamIssueMove = {
  id: string;
  fromTeamId: string;
  toTeamId: string;
  status: "running" | "done" | "failed";
  total: number;
  moved: number;
  failed: number;
  error: string | null;
};

const toMove = (r: typeof schema.teamIssueMove.$inferSelect): TeamIssueMove => ({
  id: r.id,
  fromTeamId: r.fromTeamId,
  toTeamId: r.toTeamId,
  status: r.status as TeamIssueMove["status"],
  total: r.total,
  moved: r.moved,
  failed: r.failed,
  error: r.error,
});

const liveIssuesOf = (teamId: string) =>
  and(eq(schema.issue.teamId, teamId), isNull(schema.issue.deletedAt));

export async function startTeamIssueMove(
  ctx: CommandContext,
  workspaceId: string,
  fromTeamId: string,
  input: { toTeamId: string },
): Promise<TeamIssueMove> {
  const { toTeamId } = parse(z.object({ toTeamId: z.uuid() }), input);
  if (toTeamId === fromTeamId)
    throw new CommandError("validation", "Pick another team", "toTeamId");
  return ctx.db.transaction(async (tx) => {
    const actor = await loadActor(tx, workspaceId, ctx);
    authorize(actor, "team.manage", { teamId: fromTeamId });
    authorize(actor, "issue.write", { teamId: toTeamId });
    // One run per team at a time, so two jobs never fight over the same issues.
    await tx.execute(sql`select 1 from team where id = ${fromTeamId} for update`);
    const [running] = await tx
      .select({ id: schema.teamIssueMove.id })
      .from(schema.teamIssueMove)
      .where(
        and(
          eq(schema.teamIssueMove.fromTeamId, fromTeamId),
          eq(schema.teamIssueMove.status, "running"),
        ),
      );
    if (running) throw new CommandError("conflict", "This team's issues are already moving");
    const total = await tx.$count(schema.issue, liveIssuesOf(fromTeamId));
    if (total === 0) throw new CommandError("validation", "This team has no issues to move");
    const [row] = await tx
      .insert(schema.teamIssueMove)
      .values({
        id: newId(),
        workspaceId,
        fromTeamId,
        toTeamId,
        requestedBy: ctx.principalId,
        total,
      })
      .returning();
    if (!row) throw new Error("insert failed");
    await audit(tx, ctx, workspaceId, "team.updated", {
      teamId: fromTeamId,
      movedIssuesTo: toTeamId,
      total,
    });
    await emit(tx, workspaceId, ctx.principalId, [
      { topic: "team.issues_move_requested", payload: { moveId: row.id } },
    ]);
    return toMove(row);
  });
}

/** A run's progress, for whoever may see the source team. */
export async function getTeamIssueMove(
  ctx: CommandContext,
  workspaceId: string,
  moveId: string,
): Promise<TeamIssueMove> {
  const actor = await loadActor(ctx.db, workspaceId, ctx);
  const [row] = await ctx.db
    .select()
    .from(schema.teamIssueMove)
    .where(
      and(eq(schema.teamIssueMove.id, moveId), eq(schema.teamIssueMove.workspaceId, workspaceId)),
    );
  if (!row || !actor.teamIds.has(row.fromTeamId)) throw new CommandError("not_found", "Not found");
  return toMove(row);
}

/**
 * The job's work: move what is still in the source team, in small batches, recording progress.
 * Two runs of one move can overlap (a pg-boss retry after expiry, or a second worker), so each
 * issue moves in its own transaction together with its count, and only while it is still in the
 * source team once locked: an issue moved by hand meanwhile stays where it was put, and nothing
 * is counted twice. Issues created after the move started stay too. An issue that can't move is
 * counted and skipped, not retried forever.
 */
export async function runTeamIssueMove(db: Database, moveId: string, batch = 25): Promise<void> {
  const [run] = await db
    .select()
    .from(schema.teamIssueMove)
    .where(eq(schema.teamIssueMove.id, moveId));
  if (run?.status !== "running") return;
  const skipped: string[] = [];
  let firstError: string | null = null;
  for (;;) {
    const issues = await db
      .select({ id: schema.issue.id })
      .from(schema.issue)
      .where(
        and(
          liveIssuesOf(run.fromTeamId),
          lte(schema.issue.createdAt, run.createdAt),
          skipped.length ? notInArray(schema.issue.id, skipped) : undefined,
        ),
      )
      // Parents before sub-issues keeps each step's picture tidy for people watching.
      .orderBy(sql`${schema.issue.parentId} nulls first`, schema.issue.number)
      .limit(batch);
    if (issues.length === 0) break;
    for (const { id } of issues) {
      let result: MoveResult;
      try {
        result = await moveOne(db, run, id);
      } catch (e) {
        // Access lost midway (the person was removed, a team was deleted): stop cleanly.
        if (e instanceof CommandError && (e.code === "forbidden" || e.code === "not_found")) {
          await finish(db, moveId, "failed", e.message);
          return;
        }
        skipped.push(id);
        firstError ??= e instanceof Error ? e.message : String(e);
        await db
          .update(schema.teamIssueMove)
          .set({ failed: sql`greatest(${schema.teamIssueMove.failed}, ${skipped.length})` })
          .where(and(eq(schema.teamIssueMove.id, moveId), isRunning));
        continue;
      }
      if (result === "stopped") return;
      if (result === "gone") skipped.push(id);
    }
  }
  await finish(db, moveId, "done", firstError);
}

type MoveResult = "moved" | "gone" | "stopped";
type Run = typeof schema.teamIssueMove.$inferSelect;

const isRunning = eq(schema.teamIssueMove.status, "running");

/**
 * Moves one issue and counts it, atomically. "gone": it left the source team (moved by hand, or
 * by an overlapping run); "stopped": the run already ended elsewhere, so nothing is changed.
 * Someone who can't be assigned in the new team (a private one) leaves the issue unassigned.
 */
async function moveOne(db: Database, run: Run, id: string): Promise<MoveResult> {
  const expect = { teamId: run.fromTeamId };
  const outcome = await db
    .transaction(async (tx) => {
      const ctx: CommandContext = { db: tx as unknown as Database, principalId: run.requestedBy };
      try {
        try {
          await updateIssue(ctx, run.workspaceId, id, { teamId: run.toTeamId }, expect);
        } catch (e) {
          if (!(e instanceof CommandError) || e.field !== "assigneeId") throw e;
          await updateIssue(
            ctx,
            run.workspaceId,
            id,
            { teamId: run.toTeamId, assigneeId: null },
            expect,
          );
        }
      } catch (e) {
        if (e instanceof CommandError && e.code === "conflict" && e.field === "teamId")
          return "gone";
        throw e;
      }
      const counted = await tx
        .update(schema.teamIssueMove)
        .set({
          moved: sql`${schema.teamIssueMove.moved} + 1`,
          // An issue moved into the source team after the start still moves; keep "n of total" true.
          total: sql`greatest(${schema.teamIssueMove.total}, ${schema.teamIssueMove.moved} + 1)`,
        })
        .where(and(eq(schema.teamIssueMove.id, run.id), isRunning))
        .returning({ id: schema.teamIssueMove.id });
      if (counted.length === 0) tx.rollback();
      return "moved" as const;
    })
    .catch((e: unknown) => {
      if (e instanceof TransactionRollbackError) return "stopped" as const;
      throw e;
    });
  return outcome;
}

/** Only a running move ends, so a late overlapping run can't turn "done" into "failed". */
async function finish(
  db: Database,
  moveId: string,
  status: "done" | "failed",
  error: string | null,
) {
  await db
    .update(schema.teamIssueMove)
    .set({ status, error, finishedAt: new Date() })
    .where(and(eq(schema.teamIssueMove.id, moveId), isRunning));
}
