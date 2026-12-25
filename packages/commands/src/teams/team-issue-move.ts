/**
 * Move all of a team's issues to another team (Batch 3 T12). The command records the run and
 * hands it to a job; the job moves issues one by one through updateIssue, as the person who
 * asked, so every move gets a new identifier plus an alias, statuses mapped by type and team
 * labels by name, exactly like moving a single issue.
 */
import { type Database, schema } from "@clyra/db";
import { newId } from "@clyra/domain";
import { and, eq, isNull, notInArray, sql } from "drizzle-orm";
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
 * Safe to rerun (a retry only finds what's left); an issue that can't move is counted and
 * skipped, not retried forever.
 */
export async function runTeamIssueMove(db: Database, moveId: string, batch = 25): Promise<void> {
  const [run] = await db
    .select()
    .from(schema.teamIssueMove)
    .where(eq(schema.teamIssueMove.id, moveId));
  if (run?.status !== "running") return;
  const ctx = { db, principalId: run.requestedBy };
  const skipped: string[] = [];
  let firstError: string | null = null;
  for (;;) {
    const issues = await db
      .select({ id: schema.issue.id })
      .from(schema.issue)
      .where(
        and(
          liveIssuesOf(run.fromTeamId),
          skipped.length ? notInArray(schema.issue.id, skipped) : undefined,
        ),
      )
      // Parents before sub-issues keeps each step's picture tidy for people watching.
      .orderBy(sql`${schema.issue.parentId} nulls first`, schema.issue.number)
      .limit(batch);
    if (issues.length === 0) break;
    let moved = 0;
    for (const { id } of issues) {
      try {
        await moveOne(ctx, run.workspaceId, id, run.toTeamId);
        moved++;
      } catch (e) {
        // Access lost midway (the person was removed, a team was deleted): stop cleanly.
        if (e instanceof CommandError && (e.code === "forbidden" || e.code === "not_found")) {
          await finish(db, moveId, "failed", e.message);
          return;
        }
        skipped.push(id);
        firstError ??= e instanceof Error ? e.message : String(e);
      }
    }
    await db
      .update(schema.teamIssueMove)
      .set({
        moved: sql`${schema.teamIssueMove.moved} + ${moved}`,
        failed: skipped.length,
      })
      .where(eq(schema.teamIssueMove.id, moveId));
  }
  await finish(db, moveId, "done", firstError);
}

/** Someone who can't be assigned in the new team (a private one) leaves the issue unassigned. */
async function moveOne(ctx: CommandContext, workspaceId: string, id: string, teamId: string) {
  try {
    await updateIssue(ctx, workspaceId, id, { teamId });
  } catch (e) {
    if (!(e instanceof CommandError) || e.field !== "assigneeId") throw e;
    await updateIssue(ctx, workspaceId, id, { teamId, assigneeId: null });
  }
}

async function finish(
  db: Database,
  moveId: string,
  status: "done" | "failed",
  error: string | null,
) {
  await db
    .update(schema.teamIssueMove)
    .set({ status, error, finishedAt: new Date() })
    .where(eq(schema.teamIssueMove.id, moveId));
}
