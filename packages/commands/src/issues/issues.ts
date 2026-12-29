import { type Database, schema } from "@clyra/db";
import {
  type CreateIssueInput,
  createIssueSchema,
  type DuplicateIssueInput,
  duplicateIssueSchema,
  type IssueRelationInput,
  issueIdentifier,
  issueRelationSchema,
  labelSetProblem,
  newId,
  type UpdateIssueInput,
  updateIssueSchema,
  type WorkflowStateType,
} from "@clyra/domain";
import {
  isEmptyDoc,
  type JSONContent,
  jsonToMarkdown,
  jsonToYUpdate,
  parseDocJSON,
  richDocName,
  yStateToJSON,
} from "@clyra/richtext";
import { and, asc, eq, inArray, isNull, notInArray, or, sql } from "drizzle-orm";
import { z } from "zod";
import { autoCycle, cycleIsClosed, openCycle, requireCycle } from "../cycles/index.ts";
import { projectHasTeam, requireIssueProject } from "../projects/index.ts";
import { loadRichDoc } from "../rich-docs/index.ts";
import { isUniqueViolation } from "../shared/access.ts";
import { autoSubscribe } from "../shared/auto-subscribe.ts";
import type { CommandContext, Tx } from "../shared/context.ts";
import { CommandError } from "../shared/errors.ts";
import { historyAction } from "../shared/issue-history.ts";
import {
  MODELS,
  toSyncedComment,
  toSyncedCommentReaction,
  toSyncedIssue,
  toSyncedIssueLabel,
  toSyncedReaction,
  toSyncedRelation,
} from "../shared/models.ts";
import { emit } from "../shared/outbox.ts";
import { type Actor, authorize, can, loadActor, refuseArchived } from "../shared/policy.ts";
import { appendSyncActions, groups, type PendingAction } from "../shared/sync.ts";
import { parse } from "../shared/validate.ts";
import { loadSlaConfig, slaChange, writeSlaChange } from "../slas/index.ts";
import { effectiveCyclesTeam, effectiveStatesTeam, labelTeamIds } from "../team-hierarchy/index.ts";

type IssueRow = typeof schema.issue.$inferSelect;
type RelationRow = typeof schema.issueRelation.$inferSelect;

const run = <T>(ctx: CommandContext, fn: (tx: Tx) => Promise<T>) => ctx.db.transaction(fn);

async function lockIssue(tx: Tx, workspaceId: string, issueId: string): Promise<IssueRow> {
  // Row lock: concurrent writers to one issue serialize here, so field-level LWW follows commit order.
  const [row] = await tx
    .select()
    .from(schema.issue)
    .where(
      and(
        eq(schema.issue.id, issueId),
        eq(schema.issue.workspaceId, workspaceId),
        isNull(schema.issue.deletedAt),
      ),
    )
    .for("update");
  if (!row) throw new CommandError("not_found", "Issue not found");
  return row;
}

/** Row-locks the issue's team (and a team it is moving to), in id order to avoid deadlocks. */
async function lockTeamsOf(
  tx: Tx,
  workspaceId: string,
  issueId: string,
  toTeamId: string | undefined,
): Promise<string[]> {
  const [row] = await tx
    .select({ teamId: schema.issue.teamId })
    .from(schema.issue)
    .where(and(eq(schema.issue.id, issueId), eq(schema.issue.workspaceId, workspaceId)));
  if (!row) throw new CommandError("not_found", "Issue not found");
  // A sub-team on its parent's schedule (T22) takes the parent's lock, which rollovers hold.
  const teams = [row.teamId, ...(toTeamId ? [toTeamId] : [])];
  const cycleTeams = await Promise.all(teams.map((t) => effectiveCyclesTeam(tx, t)));
  const ids = [...new Set([...teams, ...cycleTeams])].sort();
  for (const id of ids)
    await tx
      .select({ id: schema.team.id })
      .from(schema.team)
      .where(and(eq(schema.team.id, id), eq(schema.team.workspaceId, workspaceId)))
      .for("no key update");
  return ids;
}

/**
 * Serializes changes to the issue graph (parents and relations) within a workspace. Loop checks
 * read rows other than the ones being written, so without this two concurrent edits (A→B and
 * B→A) could each pass their check and together create a loop.
 */
async function lockIssueGraph(tx: Tx, workspaceId: string) {
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${`issue-graph:${workspaceId}`}, 0))`,
  );
}

/** The states a team's issues use: its own, or its parent's when it inherits them (T22). */
async function teamStates(tx: Tx, teamId: string) {
  const from = await effectiveStatesTeam(tx, teamId);
  return tx
    .select()
    .from(schema.workflowState)
    .where(eq(schema.workflowState.teamId, from))
    .orderBy(asc(schema.workflowState.position));
}

/** The state a new issue lands in when none is picked: the first unstarted state, else backlog. */
function defaultState(states: Awaited<ReturnType<typeof teamStates>>) {
  return (
    states.find((s) => s.type === "unstarted") ??
    states.find((s) => s.type === "backlog") ??
    states[0]
  );
}

/**
 * T17: an explicit cycle change also moves the status. Putting a backlog issue into a cycle makes
 * it unstarted (it's planned now); taking an unstarted issue out sends it back to Backlog when the
 * team turned that on. Started or closed work keeps its status either way.
 */
async function cycleShiftedState(
  tx: Tx,
  teamId: string,
  states: Awaited<ReturnType<typeof teamStates>>,
  state: Awaited<ReturnType<typeof teamStates>>[number],
  prevCycleId: string | null,
  cycleId: string | null | undefined,
) {
  if (cycleId === undefined || cycleId === prevCycleId) return null;
  if (cycleId && state.type === "backlog")
    return states.find((s) => s.type === "unstarted") ?? null;
  if (!cycleId && prevCycleId && state.type === "unstarted") {
    const [team] = await tx
      .select({ on: schema.team.cycleRemoveToBacklog })
      .from(schema.team)
      .where(eq(schema.team.id, teamId));
    if (team?.on) return states.find((s) => s.type === "backlog") ?? null;
  }
  return null;
}

async function requireAssignable(tx: Tx, actor: Actor, teamId: string, assigneeId: string) {
  if (assigneeId === actor.principalId && actor.teamIds.has(teamId)) return;
  const assignee = await loadActor(tx, actor.workspaceId, assigneeId).catch(() => null);
  // Not an (active) member of the workspace: bad input. A member who can't see the team (a
  // private team they aren't on, T9): refused, since assigning would hand them its issues.
  if (!assignee)
    throw new CommandError("validation", "That person isn't in this workspace", "assigneeId");
  if (!assignee.teamIds.has(teamId))
    throw new CommandError(
      "forbidden",
      "Only members of this team can be assigned its issues",
      "assigneeId",
    );
}

/**
 * The labels exist, fit the team, and form a valid set. Archived labels may stay where they are
 * (`kept`: ids the issue already has) but can't be newly applied.
 */
async function requireLabels(
  tx: Tx,
  workspaceId: string,
  teamId: string,
  labelIds: string[],
  kept: ReadonlySet<string> = new Set(),
) {
  if (labelIds.length === 0) return;
  const found = await tx
    .select({
      id: schema.label.id,
      name: schema.label.name,
      parentId: schema.label.parentId,
      isGroup: schema.label.isGroup,
      archivedAt: schema.label.archivedAt,
    })
    .from(schema.label)
    .where(
      and(
        eq(schema.label.workspaceId, workspaceId),
        inArray(schema.label.id, labelIds),
        or(
          isNull(schema.label.teamId),
          inArray(schema.label.teamId, await labelTeamIds(tx, teamId)),
        ),
      ),
    );
  if (found.length !== new Set(labelIds).size)
    throw new CommandError("validation", "A label doesn't belong to this team", "labelIds");
  const archived = found.find((l) => l.archivedAt && !kept.has(l.id));
  if (archived) throw new CommandError("validation", `"${archived.name}" is archived`, "labelIds");
  const parentIds = [...new Set(found.map((l) => l.parentId).filter((p): p is string => !!p))];
  const parents = parentIds.length
    ? await tx
        .select({
          id: schema.label.id,
          name: schema.label.name,
          parentId: schema.label.parentId,
          isGroup: schema.label.isGroup,
        })
        .from(schema.label)
        .where(inArray(schema.label.id, parentIds))
    : [];
  const problem = labelSetProblem(found, parents);
  if (problem) throw new CommandError("validation", problem, "labelIds");
}

const MAX_PARENT_DEPTH = 50;

/** A parent must exist, be visible, and not create a loop (A → B → A). Takes the graph lock. */
async function requireParent(tx: Tx, actor: Actor, issueId: string, parentId: string) {
  if (parentId === issueId)
    throw new CommandError("validation", "An issue can't be its own parent", "parentId");
  await lockIssueGraph(tx, actor.workspaceId);
  const rows = await tx.execute<{ id: string; team_id: string; depth: number }>(sql`
    with recursive up(id, team_id, parent_id, depth) as (
      select id, team_id, parent_id, 0 from issue
        where id = ${parentId} and workspace_id = ${actor.workspaceId} and deleted_at is null
      union all
      select i.id, i.team_id, i.parent_id, up.depth + 1 from issue i
        join up on i.id = up.parent_id
        where up.depth < ${MAX_PARENT_DEPTH} and i.deleted_at is null
    )
    select id, team_id, depth from up`);
  const chain = rows.rows;
  if (chain.length === 0 || !actor.teamIds.has(chain[0]?.team_id ?? ""))
    throw new CommandError("validation", "Parent issue not found", "parentId");
  if (chain.some((r) => r.id === issueId))
    throw new CommandError("validation", "That would make a loop of sub-issues", "parentId");
  if (chain.length >= MAX_PARENT_DEPTH)
    throw new CommandError("validation", "Sub-issues are nested too deeply", "parentId");
}

/**
 * Relation rules:
 * - related: symmetric, so B↔A is the same link as A↔B.
 * - duplicate: "A duplicates B" and "B duplicates A" contradict each other.
 * - blocks: no loops, direct (B blocks A) or transitive (A→B→C→A), or nothing could ever start.
 * Callers hold the graph lock.
 */
async function requireRelationAllowed(
  tx: Tx,
  workspaceId: string,
  issueId: string,
  relatedIssueId: string,
  type: IssueRelationInput["type"],
) {
  const [reverse] = await tx
    .select({ id: schema.issueRelation.id })
    .from(schema.issueRelation)
    .where(
      and(
        eq(schema.issueRelation.issueId, relatedIssueId),
        eq(schema.issueRelation.relatedIssueId, issueId),
        eq(schema.issueRelation.type, type),
      ),
    );
  if (reverse && type === "related")
    throw new CommandError("conflict", "These issues are already related");
  if (reverse && type === "duplicate")
    throw new CommandError(
      "conflict",
      "The other issue is already marked as a duplicate of this one",
    );
  if (type === "blocks") {
    // If relatedIssueId already (transitively) blocks issueId, adding issueId → relatedIssueId closes a loop.
    const loop = await tx.execute<{ id: string }>(sql`
      with recursive chain(id, depth) as (
        select related_issue_id, 1 from issue_relation
          where issue_id = ${relatedIssueId} and type = 'blocks' and workspace_id = ${workspaceId}
        union
        select r.related_issue_id, chain.depth + 1 from issue_relation r
          join chain on r.issue_id = chain.id
          where r.type = 'blocks' and chain.depth < 200
      )
      select id from chain where id = ${issueId} limit 1`);
    if (loop.rows.length)
      throw new CommandError(
        "conflict",
        "That would make a loop of blocking issues",
        "relatedIssueId",
      );
  }
}

/** A relation is visible to both issues' teams, so its actions go to both groups. */
async function relationGroups(tx: Tx, rels: RelationRow[]) {
  const ids = [...new Set(rels.flatMap((r) => [r.issueId, r.relatedIssueId]))];
  const teamOf = new Map(
    ids.length
      ? (
          await tx
            .select({ id: schema.issue.id, teamId: schema.issue.teamId })
            .from(schema.issue)
            .where(inArray(schema.issue.id, ids))
        ).map((i) => [i.id, i.teamId])
      : [],
  );
  return (r: RelationRow) =>
    [r.issueId, r.relatedIssueId]
      .map((id) => teamOf.get(id))
      .filter((t): t is string => Boolean(t))
      .map(groups.team)
      .filter((g, i, all) => all.indexOf(g) === i);
}

/** What a new sub-issue in `teamId` inherits from its parent. */
async function parentDefaults(tx: Tx, parentId: string, teamId: string) {
  const [parent] = await tx
    .select({
      teamId: schema.issue.teamId,
      projectId: schema.issue.projectId,
      milestoneId: schema.issue.milestoneId,
      cycleId: schema.issue.cycleId,
    })
    .from(schema.issue)
    .where(eq(schema.issue.id, parentId));
  const shared =
    parent?.projectId &&
    (await projectHasTeam(tx, parent.projectId, teamId)) &&
    (
      await tx
        .select({ id: schema.project.id })
        .from(schema.project)
        .where(and(eq(schema.project.id, parent.projectId), isNull(schema.project.deletedAt)))
    ).length > 0;
  return {
    projectId: shared ? (parent?.projectId ?? null) : null,
    milestoneId: shared ? (parent?.milestoneId ?? null) : null,
    cycleId: parent?.teamId === teamId ? (parent?.cycleId ?? null) : null,
  };
}

/** started/completed/canceled timestamps follow the state type, like Linear. */
function stateTimestamps(prev: IssueRow | null, type: WorkflowStateType, now: Date) {
  return {
    startedAt:
      type === "started" || type === "completed"
        ? (prev?.startedAt ?? now)
        : (prev?.startedAt ?? null),
    completedAt: type === "completed" ? (prev?.completedAt ?? now) : null,
    canceledAt: type === "canceled" ? (prev?.canceledAt ?? now) : null,
  };
}

/**
 * The stored description of a new issue: from its rich document when the client sent one (the
 * document then seeds the collaborative description, so mentions and formatting survive),
 * otherwise the markdown as given.
 */
function createDescription(data: CreateIssueInput): {
  description: string | null;
  docState: Uint8Array | null;
} {
  if (!data.descriptionDoc) return { description: data.description, docState: null };
  let doc: JSONContent;
  try {
    doc = parseDocJSON(data.descriptionDoc);
  } catch {
    throw new CommandError("validation", "This description can't be saved", "description");
  }
  if (isEmptyDoc(doc)) return { description: null, docState: null };
  return { description: jsonToMarkdown(doc), docState: jsonToYUpdate(doc) };
}

export async function createIssue(
  ctx: CommandContext,
  workspaceId: string,
  input: CreateIssueInput,
) {
  const data = parse(createIssueSchema, input);
  const { description, docState } = createDescription(data);
  try {
    return await run(ctx, async (tx) => {
      const actor = await loadActor(tx, workspaceId, ctx);
      authorize(actor, "issue.write", { teamId: data.teamId });

      const states = await teamStates(tx, data.teamId);
      const state = data.stateId ? states.find((s) => s.id === data.stateId) : defaultState(states);
      if (!state) throw new CommandError("validation", "Pick a status from this team", "stateId");
      if (data.assigneeId) await requireAssignable(tx, actor, data.teamId, data.assigneeId);
      await requireLabels(tx, workspaceId, data.teamId, data.labelIds);
      if (data.parentId) await requireParent(tx, actor, data.id, data.parentId);
      // A sub-issue takes what the caller left out (undefined, not null) from its parent: the
      // project when it is shared with the sub-issue's team, and the cycle within one team.
      const inherited = data.parentId
        ? await parentDefaults(tx, data.parentId, data.teamId)
        : { projectId: null, milestoneId: null, cycleId: null };
      const projectId = data.projectId === undefined ? inherited.projectId : data.projectId;
      const milestoneId =
        data.milestoneId !== undefined
          ? data.milestoneId
          : data.projectId === undefined
            ? inherited.milestoneId
            : null;
      if (projectId)
        await requireIssueProject(tx, actor, data.teamId, projectId, milestoneId ?? null);
      else if (milestoneId)
        throw new CommandError("validation", "Pick a project first", "milestoneId");

      // The team row lock serializes numbering, so ENG-123 is never handed out twice.
      const [seq] = await tx
        .update(schema.team)
        .set({ issueSeq: sql`${schema.team.issueSeq} + 1` })
        .where(eq(schema.team.id, data.teamId))
        .returning({ n: schema.team.issueSeq });
      if (!seq) throw new CommandError("not_found", "Team not found");
      // After the team row lock, like the cycle scheduler, so a cycle can't be completed or
      // removed between this check and commit.
      if (data.cycleId) await requireCycle(tx, data.teamId, data.cycleId);
      const parentCycle =
        data.cycleId === undefined &&
        inherited.cycleId &&
        !(await cycleIsClosed(tx, inherited.cycleId))
          ? inherited.cycleId
          : null;
      const cycleId = data.cycleId ?? parentCycle ?? (await autoCycle(tx, data.teamId, state.type));

      // New issues go to the top of their column.
      const [top] = await tx
        .select({ min: sql<number | null>`min(${schema.issue.sortOrder})` })
        .from(schema.issue)
        .where(and(eq(schema.issue.teamId, data.teamId), eq(schema.issue.stateId, state.id)));

      const now = new Date();
      const [inserted] = await tx
        .insert(schema.issue)
        .values({
          id: data.id,
          workspaceId,
          teamId: data.teamId,
          number: seq.n,
          title: data.title,
          description,
          stateId: state.id,
          assigneeId: data.assigneeId,
          creatorId: ctx.principalId,
          priority: data.priority,
          estimate: data.estimate,
          parentId: data.parentId,
          dueDate: data.dueDate,
          projectId: projectId ?? null,
          milestoneId: milestoneId ?? null,
          cycleId,
          sortOrder: (top?.min ?? 1) - 1,
          ...stateTimestamps(null, state.type, now),
          createdAt: now,
          updatedAt: now,
        })
        .returning();
      if (!inserted) throw new Error("insert failed");
      if (docState)
        await tx
          .insert(schema.richDoc)
          .values({
            name: richDocName({ kind: "issue", id: inserted.id, field: "description" }),
            workspaceId,
            state: docState,
          })
          .onConflictDoNothing();

      const labels = [...new Set(data.labelIds)].map((labelId) => ({
        id: newId(),
        workspaceId,
        issueId: inserted.id,
        labelId,
      }));
      if (labels.length) await tx.insert(schema.issueLabel).values(labels);
      // SLA rules see the new issue with its labels; the insert action below carries the result.
      const slaConfig = await loadSlaConfig(tx, workspaceId);
      const sla = await slaChange(tx, inserted, state.type, slaConfig, now);
      const issue = sla ? (await writeSlaChange(tx, inserted, sla, now)).row : inserted;

      const history = {
        id: newId(),
        workspaceId,
        issueId: issue.id,
        actorId: ctx.principalId,
        kind: "created",
        changes: {},
      };
      await tx.insert(schema.issueHistory).values(history);
      await emit(tx, workspaceId, ctx.principalId, [
        {
          topic: "issue.created",
          payload: {
            issueId: issue.id,
            teamId: issue.teamId,
            assigneeId: issue.assigneeId,
            parentId: issue.parentId,
          },
        },
      ]);

      const g = [groups.team(issue.teamId)];
      const subscribed = await autoSubscribe(
        tx,
        workspaceId,
        { kind: "issue", issueId: issue.id },
        [
          { userId: ctx.principalId, reason: "creator" },
          { userId: issue.assigneeId, reason: "assignee" },
        ],
      );
      await appendSyncActions(
        tx,
        workspaceId,
        ctx.principalId,
        [
          {
            model: MODELS.issue,
            modelId: issue.id,
            action: "I",
            syncGroups: g,
            data: toSyncedIssue(issue),
          },
          ...labels.map((l) => ({
            model: MODELS.issueLabel,
            modelId: l.id,
            action: "I" as const,
            syncGroups: g,
            data: toSyncedIssueLabel(l),
          })),
          historyAction(workspaceId, issue.teamId, history),
          ...subscribed,
        ],
        ctx.clientTxId ?? null,
      );
      return toSyncedIssue(issue);
    });
  } catch (e) {
    if (isUniqueViolation(e)) throw new CommandError("conflict", "This issue already exists", "id");
    throw e;
  }
}

/**
 * A copy of an issue as a new issue, and of the chosen direct sub-issues under it, in one
 * transaction. The copy keeps the title, the description (its rich document, so mentions and
 * formatting survive), priority, assignee, estimate, labels, project, milestone, open cycle, due
 * date and parent. A finished issue's copy starts in the team's default status. Comments,
 * relations and history stay with the original. Sub-issues that moved or were deleted meanwhile
 * are skipped.
 */
export async function duplicateIssue(
  ctx: CommandContext,
  workspaceId: string,
  input: DuplicateIssueInput,
) {
  const data = parse(duplicateIssueSchema, input);
  return run(ctx, async (tx) => {
    const actor = await loadActor(tx, workspaceId, ctx);
    // Each copy goes through createIssue (its checks, history, sync) as a savepoint of this one.
    const inner: CommandContext = { ...ctx, db: tx as unknown as Database };
    const source = await readableIssue(tx, actor, data.sourceId);
    const issue = await createIssue(
      inner,
      workspaceId,
      await copyOf(tx, actor, source, data.id, source.parentId),
    );
    const wanted = new Map(data.subIssues.map((s) => [s.sourceId, s.id]));
    const children = wanted.size
      ? await tx
          .select()
          .from(schema.issue)
          .where(
            and(
              eq(schema.issue.parentId, source.id),
              inArray(schema.issue.id, [...wanted.keys()]),
              isNull(schema.issue.deletedAt),
            ),
          )
          .orderBy(asc(schema.issue.sortOrder))
      : [];
    const subIssues = [];
    for (const child of children) {
      if (!can(actor, "issue.read", { teamId: child.teamId })) continue;
      const id = wanted.get(child.id) as string;
      subIssues.push(
        await createIssue(inner, workspaceId, await copyOf(tx, actor, child, id, issue.id)),
      );
    }
    return { issue, subIssues };
  });
}

async function readableIssue(tx: Tx, actor: Actor, issueId: string): Promise<IssueRow> {
  const [row] = await tx
    .select()
    .from(schema.issue)
    .where(
      and(
        eq(schema.issue.id, issueId),
        eq(schema.issue.workspaceId, actor.workspaceId),
        isNull(schema.issue.deletedAt),
      ),
    );
  if (!row || !can(actor, "issue.read", { teamId: row.teamId }))
    throw new CommandError("not_found", "Issue not found");
  return row;
}

/** createIssue input that copies `source`; what no longer fits (a closed cycle…) is left out. */
async function copyOf(
  tx: Tx,
  actor: Actor,
  source: IssueRow,
  id: string,
  parentId: string | null,
): Promise<CreateIssueInput> {
  // One query at a time: a transaction is one connection.
  // Archived labels can't be applied to new issues, so the copy goes without them.
  const labels = await tx
    .select({ labelId: schema.issueLabel.labelId })
    .from(schema.issueLabel)
    .innerJoin(schema.label, eq(schema.label.id, schema.issueLabel.labelId))
    .where(and(eq(schema.issueLabel.issueId, source.id), isNull(schema.label.archivedAt)));
  const states = await teamStates(tx, source.teamId);
  const doc = await loadRichDoc(
    tx as unknown as Database,
    richDocName({ kind: "issue", id: source.id, field: "description" }),
  );
  const stateType = states.find((s) => s.id === source.stateId)?.type;
  const closed = stateType === "completed" || stateType === "canceled";
  let assigneeId = source.assigneeId;
  if (assigneeId)
    assigneeId = await requireAssignable(tx, actor, source.teamId, assigneeId).then(
      () => assigneeId,
      () => null,
    );
  const projectId =
    source.projectId && (await projectHasTeam(tx, source.projectId, source.teamId))
      ? source.projectId
      : null;
  const cycleId =
    source.cycleId && !(await cycleIsClosed(tx, source.cycleId)) ? source.cycleId : null;
  return {
    id,
    teamId: source.teamId,
    title: source.title,
    description: source.description,
    descriptionDoc: doc ? (yStateToJSON(doc) as Record<string, unknown>) : null,
    stateId: closed ? null : source.stateId,
    assigneeId,
    priority: source.priority,
    estimate: source.estimate,
    labelIds: labels.map((l) => l.labelId),
    parentId,
    dueDate: source.dueDate,
    projectId,
    milestoneId: projectId ? source.milestoneId : null,
    cycleId,
  };
}

const TRACKED_FIELDS = [
  "title",
  // Once the description has a collaborative document (rich_doc), that document is the source
  // of truth and the next snapshot overwrites a description set here. The web app edits it only
  // through the collab service; API writes to it are a known gap until the API edits the doc.
  "description",
  "stateId",
  "assigneeId",
  "priority",
  "estimate",
  "parentId",
  "dueDate",
  "teamId",
  "projectId",
  "milestoneId",
  "cycleId",
] as const;

export async function updateIssue(
  ctx: CommandContext,
  workspaceId: string,
  issueId: string,
  input: UpdateIssueInput,
  /** Internal: refuse unless the issue is still in this team once locked (team issue moves). */
  expect?: { teamId: string },
) {
  const patch = parse(updateIssueSchema, input);
  return run(ctx, async (tx) => {
    const actor = await loadActor(tx, workspaceId, ctx);
    // Graph lock before the row lock: the same order requireParent and relations use.
    // Closing an issue can close its parent or sub-issues (team rules), which also needs the
    // graph lock, so cascades in one workspace don't lock each other's rows in opposite orders.
    const graphLocked =
      Boolean(patch.parentId) ||
      (patch.stateId !== undefined && (await closeRulesApply(tx, issueId, patch.stateId)));
    if (graphLocked) await lockIssueGraph(tx, workspaceId);
    // A change that can touch the issue's cycle takes the team row lock first (team → issue, the
    // scheduler's order), so cycles can't be completed or dropped underneath it.
    const cycleSensitive =
      patch.cycleId !== undefined || patch.stateId !== undefined || patch.teamId !== undefined;
    const lockedTeams = cycleSensitive
      ? await lockTeamsOf(tx, workspaceId, issueId, patch.teamId)
      : null;
    const prev = await lockIssue(tx, workspaceId, issueId);
    authorize(actor, "issue.write", { teamId: prev.teamId });
    refuseArchived(prev);
    if (expect && prev.teamId !== expect.teamId)
      throw new CommandError("conflict", "The issue left the team", "teamId");
    if (lockedTeams && !lockedTeams.includes(prev.teamId))
      throw new CommandError("conflict", "The issue moved to another team meanwhile; try again");

    const moving = patch.teamId !== undefined && patch.teamId !== prev.teamId;
    const teamId = patch.teamId ?? prev.teamId;
    if (moving) authorize(actor, "issue.write", { teamId });

    const states = await teamStates(tx, teamId);
    let stateId = patch.stateId ?? prev.stateId;
    if (moving && patch.stateId === undefined) {
      // Keep the same kind of status in the new team (In Progress → its first "started" state).
      const prevType = (await teamStates(tx, prev.teamId)).find((s) => s.id === prev.stateId)?.type;
      stateId = (states.find((s) => s.type === prevType) ?? defaultState(states))?.id ?? stateId;
    }
    let state = states.find((s) => s.id === stateId);
    if (!state) throw new CommandError("validation", "Pick a status from this team", "stateId");
    if (patch.stateId === undefined && !moving) {
      const shifted = await cycleShiftedState(
        tx,
        teamId,
        states,
        state,
        prev.cycleId,
        patch.cycleId,
      );
      if (shifted) state = shifted;
    }

    const assigneeId = patch.assigneeId === undefined ? prev.assigneeId : patch.assigneeId;
    if (assigneeId && (patch.assigneeId !== undefined || moving))
      await requireAssignable(tx, actor, teamId, assigneeId);
    if (patch.parentId) await requireParent(tx, actor, issueId, patch.parentId);

    // Project and milestone: a new project clears the milestone unless one is given with it, and
    // an issue moving to a team the project isn't shared with leaves the project.
    let projectId = patch.projectId === undefined ? prev.projectId : patch.projectId;
    let milestoneId =
      patch.milestoneId !== undefined
        ? patch.milestoneId
        : projectId !== prev.projectId
          ? null
          : prev.milestoneId;
    if (
      moving &&
      projectId &&
      patch.projectId === undefined &&
      !(await projectHasTeam(tx, projectId, teamId))
    ) {
      projectId = null;
      milestoneId = null;
    }
    // A newly chosen project or milestone must be live and fit; a move that keeps the project was
    // checked (and locked) above, and clearing the milestone needs no check at all.
    if (projectId && (patch.projectId !== undefined || patch.milestoneId))
      await requireIssueProject(tx, actor, teamId, projectId, milestoneId);
    if (!projectId && milestoneId)
      throw new CommandError("validation", "Pick a project first", "milestoneId");

    // Cycles belong to one team, so a move leaves the cycle; reaching started/completed can put
    // the issue in the running cycle when the team turned that on.
    let cycleId = patch.cycleId !== undefined ? patch.cycleId : moving ? null : prev.cycleId;
    if (patch.cycleId) await requireCycle(tx, teamId, patch.cycleId);
    if (patch.cycleId === undefined && !moving) {
      const prevType = states.find((s) => s.id === prev.stateId)?.type;
      const reopened =
        (prevType === "completed" || prevType === "canceled") &&
        state.type !== "completed" &&
        state.type !== "canceled";
      // Reopened work can't stay in a cycle that's over: it joins the running (or next) one.
      if (reopened && cycleId && (await cycleIsClosed(tx, cycleId)))
        cycleId = await openCycle(tx, teamId);
      // Only reaching a new kind of status auto-adds, so taking an issue out of the cycle by
      // hand sticks through In Progress → In Review.
      if (!cycleId && state.type !== prevType) cycleId = await autoCycle(tx, teamId, state.type);
    } else if (patch.cycleId === undefined && moving) {
      cycleId = await autoCycle(tx, teamId, state.type);
    }

    const now = new Date();
    const set: Partial<typeof schema.issue.$inferInsert> = { updatedAt: now };
    for (const f of [...TRACKED_FIELDS, "sortOrder"] as const) {
      if (patch[f] !== undefined) (set as Record<string, unknown>)[f] = patch[f];
    }
    set.stateId = state.id;
    set.projectId = projectId;
    set.milestoneId = milestoneId;
    set.cycleId = cycleId;
    if (state.id !== prev.stateId) Object.assign(set, stateTimestamps(prev, state.type, now));
    // An SLA set by hand starts now; the rules below may still replace it if a new rule matches.
    const slaConfig = await loadSlaConfig(tx, workspaceId);
    if (patch.slaBreachesAt !== undefined) {
      if (!slaConfig.enabled)
        throw new CommandError("validation", "SLAs are turned off", "slaBreachesAt");
      set.slaBreachesAt = patch.slaBreachesAt ? new Date(patch.slaBreachesAt) : null;
      set.slaStartedAt = patch.slaBreachesAt ? now : null;
      set.slaNotified = 0;
    }
    // An issue has an SLA or a due date, never both (IS13, as in Linear): an SLA clears the due
    // date, and a due date can't be set while an SLA runs.
    if (set.slaBreachesAt) set.dueDate = null;
    else if (patch.dueDate && set.slaBreachesAt === undefined && prev.slaBreachesAt)
      throw new CommandError(
        "validation",
        "This issue has an SLA: remove it to set a due date",
        "dueDate",
      );

    const actions: PendingAction[] = [];
    let oldIdentifier: string | null = null;
    if (moving) {
      const [seq] = await tx
        .update(schema.team)
        .set({ issueSeq: sql`${schema.team.issueSeq} + 1` })
        .where(eq(schema.team.id, teamId))
        .returning({ n: schema.team.issueSeq });
      const [oldTeam] = await tx
        .select({ key: schema.team.key })
        .from(schema.team)
        .where(eq(schema.team.id, prev.teamId));
      if (!seq || !oldTeam) throw new CommandError("not_found", "Team not found");
      set.number = seq.n;
      oldIdentifier = issueIdentifier(oldTeam.key, prev.number);
      await tx
        .insert(schema.issueIdentifierAlias)
        .values({ id: newId(), workspaceId, identifier: oldIdentifier, issueId })
        .onConflictDoUpdate({
          target: [schema.issueIdentifierAlias.workspaceId, schema.issueIdentifierAlias.identifier],
          set: { issueId },
        });
      // Workspace labels travel as they are, and so do labels of a team above both (T22). Other
      // team labels, the old team's or ones it inherited, become a label of the same name the
      // new team can use (T12), or are dropped when it has none. The new rows sync below.
      const usable = await labelTeamIds(tx, teamId);
      const dropped = await tx.execute<{ id: string; name: string }>(sql`
        delete from issue_label il using label l
        where il.label_id = l.id and il.issue_id = ${issueId} and l.team_id is not null
          and l.team_id not in ${usable}
        returning il.id, l.name`);
      for (const r of dropped.rows)
        actions.push({
          model: MODELS.issueLabel,
          modelId: r.id,
          action: "D",
          syncGroups: [groups.team(prev.teamId)],
        });
      const names = [...new Set(dropped.rows.map((r) => r.name.toLowerCase()))];
      if (names.length) {
        const matches = await tx
          .select({ id: schema.label.id })
          .from(schema.label)
          .where(
            and(
              inArray(schema.label.teamId, usable),
              eq(schema.label.isGroup, false),
              isNull(schema.label.archivedAt),
              inArray(sql`lower(${schema.label.name})`, names),
            ),
          );
        if (matches.length)
          await tx
            .insert(schema.issueLabel)
            .values(matches.map((m) => ({ id: newId(), workspaceId, issueId, labelId: m.id })))
            .onConflictDoNothing();
      }
    }

    // Rules run on the issue as it is about to be stored (labels already moved with the team).
    const sla = await slaChange(tx, { ...prev, ...set }, state.type, slaConfig, now);
    if (sla) Object.assign(set, sla, sla.slaBreachesAt !== undefined ? { slaNotified: 0 } : {});
    if (sla?.slaBreachesAt) set.dueDate = null;

    const [next] = await tx
      .update(schema.issue)
      .set(set)
      .where(eq(schema.issue.id, issueId))
      .returning();
    if (!next) throw new Error("update failed");

    const changes: Record<string, { from: unknown; to: unknown }> = {};
    for (const f of TRACKED_FIELDS) {
      if (next[f] !== prev[f]) changes[f] = { from: prev[f], to: next[f] };
    }
    if (oldIdentifier) changes.identifier = { from: oldIdentifier, to: null };

    if (moving) {
      // Clients that lose sight of the issue drop it (and, locally, its labels and relations);
      // clients that gain sight get the full row plus everything attached to it. A client that
      // sees both teams applies D then I and ends up with the complete issue again.
      actions.push(
        {
          model: MODELS.issue,
          modelId: issueId,
          action: "D",
          syncGroups: [groups.team(prev.teamId)],
        },
        {
          model: MODELS.issue,
          modelId: issueId,
          action: "I",
          syncGroups: [groups.team(teamId)],
          data: toSyncedIssue(next),
        },
      );
      const kept = await tx
        .select()
        .from(schema.issueLabel)
        .where(eq(schema.issueLabel.issueId, issueId));
      for (const l of kept)
        actions.push({
          model: MODELS.issueLabel,
          modelId: l.id,
          action: "I",
          syncGroups: [groups.team(teamId)],
          data: toSyncedIssueLabel(l),
        });
      const reactions = await tx
        .select()
        .from(schema.issueReaction)
        .where(eq(schema.issueReaction.issueId, issueId));
      for (const r of reactions)
        actions.push({
          model: MODELS.issueReaction,
          modelId: r.id,
          action: "I",
          syncGroups: [groups.team(teamId)],
          data: toSyncedReaction(r),
        });
      const comments = await tx
        .select()
        .from(schema.comment)
        .where(eq(schema.comment.issueId, issueId));
      for (const c of comments)
        actions.push({
          model: MODELS.comment,
          modelId: c.id,
          action: "I",
          syncGroups: [groups.team(teamId)],
          data: toSyncedComment(c),
        });
      const commentReactions = await tx
        .select()
        .from(schema.commentReaction)
        .where(eq(schema.commentReaction.issueId, issueId));
      for (const r of commentReactions)
        actions.push({
          model: MODELS.commentReaction,
          modelId: r.id,
          action: "I",
          syncGroups: [groups.team(teamId)],
          data: toSyncedCommentReaction(r),
        });
      const rels = await tx
        .select()
        .from(schema.issueRelation)
        .where(
          or(
            eq(schema.issueRelation.issueId, issueId),
            eq(schema.issueRelation.relatedIssueId, issueId),
          ),
        );
      const relGroups = await relationGroups(tx, rels);
      for (const r of rels)
        actions.push({
          model: MODELS.issueRelation,
          modelId: r.id,
          action: "I",
          // To the new team, the other issue's team, and the old team: clients there dropped the
          // relation locally when they applied the D above, and may still see the other issue.
          syncGroups: [...new Set([...relGroups(r), groups.team(prev.teamId)])],
          data: toSyncedRelation(r),
        });
    } else {
      const synced = toSyncedIssue(next);
      const was = toSyncedIssue(prev);
      // Only what actually changed travels, so concurrent edits to other fields aren't clobbered.
      const fields = (Object.keys(synced) as (keyof typeof synced)[]).filter(
        (k) => synced[k] !== was[k],
      );
      actions.push({
        model: MODELS.issue,
        modelId: issueId,
        action: "U",
        syncGroups: [groups.team(teamId)],
        data: Object.fromEntries(fields.map((k) => [k, synced[k]])),
      });
    }

    if (Object.keys(changes).length) {
      const history = {
        id: newId(),
        workspaceId,
        issueId,
        actorId: ctx.principalId,
        kind: moving ? "moved" : "updated",
        changes,
      };
      await tx.insert(schema.issueHistory).values(history);
      actions.push(historyAction(workspaceId, teamId, history));
      await emit(tx, workspaceId, ctx.principalId, [
        { topic: "issue.updated", payload: { issueId, teamId, changes } },
      ]);
    }

    if (graphLocked && state.id !== prev.stateId && isClosed(state.type))
      await applyCloseRules(tx, workspaceId, next, state.type, actions);

    // A new assignee follows the issue (requireAssignable above checked they can see it).
    if (next.assigneeId && next.assigneeId !== prev.assigneeId)
      actions.push(
        ...(await autoSubscribe(tx, workspaceId, { kind: "issue", issueId }, [
          { userId: next.assigneeId, reason: "assignee" },
        ])),
      );

    await appendSyncActions(tx, workspaceId, ctx.principalId, actions, ctx.clientTxId ?? null);
    return toSyncedIssue(next);
  });
}

const isClosed = (t: string | undefined): t is "completed" | "canceled" =>
  t === "completed" || t === "canceled";

/** Moving the issue to `stateId` would close it while a parent/sub-issue rule is on. */
async function closeRulesApply(tx: Tx, issueId: string, stateId: string): Promise<boolean> {
  const rows = await tx.execute<{ applies: boolean }>(sql`
    select (
      (select type from workflow_state where id = ${stateId}) in ('completed', 'canceled')
      and (
        (t.auto_close_children and exists (
          select 1 from issue c where c.parent_id = i.id and c.deleted_at is null))
        or exists (
          select 1 from issue p join team pt on pt.id = p.team_id
          where p.id = i.parent_id and p.deleted_at is null and pt.auto_close_parent)
      )
    ) as applies
    from issue i join team t on t.id = i.team_id
    where i.id = ${issueId}`);
  return rows.rows[0]?.applies === true;
}

async function closedState(tx: Tx, teamId: string, type: "completed" | "canceled") {
  const from = await effectiveStatesTeam(tx, teamId);
  const [state] = await tx
    .select()
    .from(schema.workflowState)
    .where(and(eq(schema.workflowState.teamId, from), eq(schema.workflowState.type, type)))
    .orderBy(asc(schema.workflowState.position))
    .limit(1);
  return state;
}

/** A state change made by a team rule: no actor, so the activity reads "Clyra". */
async function autoSetState(
  tx: Tx,
  workspaceId: string,
  row: IssueRow,
  target: typeof schema.workflowState.$inferSelect,
  actions: PendingAction[],
): Promise<IssueRow> {
  const now = new Date();
  const [next] = await tx
    .update(schema.issue)
    .set({ stateId: target.id, ...stateTimestamps(row, target.type, now), updatedAt: now })
    .where(eq(schema.issue.id, row.id))
    .returning();
  if (!next) throw new Error("update failed");
  const synced = toSyncedIssue(next);
  const was = toSyncedIssue(row);
  const fields = (Object.keys(synced) as (keyof typeof synced)[]).filter(
    (k) => synced[k] !== was[k],
  );
  actions.push({
    model: MODELS.issue,
    modelId: row.id,
    action: "U",
    syncGroups: [groups.team(row.teamId)],
    data: Object.fromEntries(fields.map((k) => [k, synced[k]])),
  });
  const changes = { stateId: { from: row.stateId, to: target.id } };
  const history = {
    id: newId(),
    workspaceId,
    issueId: row.id,
    actorId: null,
    kind: "updated",
    changes,
  };
  await tx.insert(schema.issueHistory).values(history);
  actions.push(historyAction(workspaceId, row.teamId, history));
  await emit(tx, workspaceId, null, [
    { topic: "issue.updated", payload: { issueId: row.id, teamId: row.teamId, changes } },
  ]);
  return next;
}

/**
 * Team rules after `issue` closed (callers hold the graph lock):
 * - its team's "auto-close sub-issues" closes open sub-issues the same way (done → done,
 *   canceled → canceled), and so on down;
 * - the parent's team's "auto-close parent" completes the parent once every sub-issue is
 *   closed and at least one is completed, and so on up.
 */
async function applyCloseRules(
  tx: Tx,
  workspaceId: string,
  issue: IssueRow,
  type: "completed" | "canceled",
  actions: PendingAction[],
  direction: "both" | "down" | "up" = "both",
  depth = 0,
): Promise<void> {
  if (depth > MAX_PARENT_DEPTH) return;
  if (direction !== "up") {
    const [team] = await tx
      .select({ on: schema.team.autoCloseChildren })
      .from(schema.team)
      .where(eq(schema.team.id, issue.teamId));
    if (team?.on) {
      const open = await tx
        .select({ issue: schema.issue })
        .from(schema.issue)
        .innerJoin(schema.workflowState, eq(schema.workflowState.id, schema.issue.stateId))
        .where(
          and(
            eq(schema.issue.parentId, issue.id),
            isNull(schema.issue.deletedAt),
            notInArray(schema.workflowState.type, ["completed", "canceled"]),
          ),
        )
        .orderBy(asc(schema.issue.id))
        .for("update", { of: schema.issue });
      for (const { issue: child } of open) {
        const target = await closedState(tx, child.teamId, type);
        if (!target) continue;
        const closed = await autoSetState(tx, workspaceId, child, target, actions);
        await applyCloseRules(tx, workspaceId, closed, type, actions, "down", depth + 1);
      }
    }
  }
  if (direction !== "down" && issue.parentId) {
    const [row] = await tx
      .select({ parent: schema.issue, on: schema.team.autoCloseParent })
      .from(schema.issue)
      .innerJoin(schema.team, eq(schema.team.id, schema.issue.teamId))
      .where(and(eq(schema.issue.id, issue.parentId), isNull(schema.issue.deletedAt)))
      .for("update", { of: schema.issue });
    if (!row?.on) return;
    const types = await tx
      .select({ id: schema.issue.id, type: schema.workflowState.type })
      .from(schema.issue)
      .innerJoin(schema.workflowState, eq(schema.workflowState.id, schema.issue.stateId))
      .where(
        or(
          eq(schema.issue.id, row.parent.id),
          and(eq(schema.issue.parentId, row.parent.id), isNull(schema.issue.deletedAt)),
        ),
      );
    const parentType = types.find((t) => t.id === row.parent.id)?.type;
    const children = types.filter((t) => t.id !== row.parent.id);
    if (isClosed(parentType) || !children.length) return;
    if (!children.every((c) => isClosed(c.type))) return;
    if (!children.some((c) => c.type === "completed")) return;
    const target = await closedState(tx, row.parent.teamId, "completed");
    if (!target) return;
    const closed = await autoSetState(tx, workspaceId, row.parent, target, actions);
    await applyCloseRules(tx, workspaceId, closed, "completed", actions, "up", depth + 1);
  }
}

/**
 * Soft delete (restorable from trash in M2). Sub-issues are detached, not deleted. Relations are
 * removed: a link to an issue nobody can see would dangle in every client.
 */
export async function deleteIssue(ctx: CommandContext, workspaceId: string, issueId: string) {
  return run(ctx, async (tx) => {
    const actor = await loadActor(tx, workspaceId, ctx);
    await lockIssueGraph(tx, workspaceId);
    const prev = await lockIssue(tx, workspaceId, issueId);
    authorize(actor, "issue.write", { teamId: prev.teamId });
    const now = new Date();
    await tx
      .update(schema.issue)
      .set({ deletedAt: now, updatedAt: now })
      .where(eq(schema.issue.id, issueId));
    const children = await tx
      .update(schema.issue)
      .set({ parentId: null, updatedAt: now })
      .where(and(eq(schema.issue.parentId, issueId), isNull(schema.issue.deletedAt)))
      .returning({ id: schema.issue.id, teamId: schema.issue.teamId });
    const rels = await tx
      .select()
      .from(schema.issueRelation)
      .where(
        or(
          eq(schema.issueRelation.issueId, issueId),
          eq(schema.issueRelation.relatedIssueId, issueId),
        ),
      );
    const relGroups = await relationGroups(tx, rels);
    if (rels.length)
      await tx.delete(schema.issueRelation).where(
        inArray(
          schema.issueRelation.id,
          rels.map((r) => r.id),
        ),
      );
    const history = {
      id: newId(),
      workspaceId,
      issueId,
      actorId: ctx.principalId,
      kind: "deleted",
      changes: {},
    };
    await tx.insert(schema.issueHistory).values(history);
    await emit(tx, workspaceId, ctx.principalId, [
      { topic: "issue.deleted", payload: { issueId, teamId: prev.teamId } },
    ]);
    await appendSyncActions(
      tx,
      workspaceId,
      ctx.principalId,
      [
        ...rels.map((r) => ({
          model: MODELS.issueRelation,
          modelId: r.id,
          action: "D" as const,
          syncGroups: relGroups(r),
        })),
        {
          model: MODELS.issue,
          modelId: issueId,
          action: "D",
          syncGroups: [groups.team(prev.teamId)],
        },
        ...children.map((c) => ({
          model: MODELS.issue,
          modelId: c.id,
          action: "U" as const,
          syncGroups: [groups.team(c.teamId)],
          data: { parentId: null, updatedAt: now.toISOString() },
        })),
      ],
      ctx.clientTxId ?? null,
    );
  });
}

const setLabelsSchema = z.object({ labelIds: z.array(z.uuid()).max(20) });

/** Replace an issue's labels; only the difference is written and synced. */
export async function setIssueLabels(
  ctx: CommandContext,
  workspaceId: string,
  issueId: string,
  input: { labelIds: string[] },
) {
  const { labelIds } = parse(setLabelsSchema, input);
  return run(ctx, async (tx) => {
    const actor = await loadActor(tx, workspaceId, ctx);
    const issue = await lockIssue(tx, workspaceId, issueId);
    authorize(actor, "issue.write", { teamId: issue.teamId });
    refuseArchived(issue);
    const wanted = new Set(labelIds);
    const current = await tx
      .select()
      .from(schema.issueLabel)
      .where(eq(schema.issueLabel.issueId, issueId));
    const have = new Set(current.map((l) => l.labelId));
    await requireLabels(tx, workspaceId, issue.teamId, [...wanted], have);
    const removed = current.filter((l) => !wanted.has(l.labelId));
    const added = [...wanted]
      .filter((id) => !have.has(id))
      .map((labelId) => ({ id: newId(), workspaceId, issueId, labelId }));
    if (removed.length === 0 && added.length === 0) return;

    if (removed.length)
      await tx.delete(schema.issueLabel).where(
        inArray(
          schema.issueLabel.id,
          removed.map((l) => l.id),
        ),
      );
    if (added.length) await tx.insert(schema.issueLabel).values(added);
    const history = {
      id: newId(),
      workspaceId,
      issueId,
      actorId: ctx.principalId,
      kind: "labels",
      changes: { labels: { from: [...have], to: [...wanted] } },
    };
    await tx.insert(schema.issueHistory).values(history);
    // A label can be what an SLA rule matches on.
    const [st] = await tx
      .select({ type: schema.workflowState.type })
      .from(schema.workflowState)
      .where(eq(schema.workflowState.id, issue.stateId));
    const now = new Date();
    const sla = st
      ? await slaChange(tx, issue, st.type, await loadSlaConfig(tx, workspaceId), now)
      : null;
    const slaAction = sla ? (await writeSlaChange(tx, issue, sla, now)).action : null;

    const g = [groups.team(issue.teamId)];
    await appendSyncActions(
      tx,
      workspaceId,
      ctx.principalId,
      [
        ...removed.map((l) => ({
          model: MODELS.issueLabel,
          modelId: l.id,
          action: "D" as const,
          syncGroups: g,
        })),
        ...added.map((l) => ({
          model: MODELS.issueLabel,
          modelId: l.id,
          action: "I" as const,
          syncGroups: g,
          data: toSyncedIssueLabel(l),
        })),
        historyAction(workspaceId, issue.teamId, history),
        ...(slaAction ? [slaAction] : []),
      ],
      ctx.clientTxId ?? null,
    );
  });
}

export async function createIssueRelation(
  ctx: CommandContext,
  workspaceId: string,
  input: IssueRelationInput,
) {
  const data = parse(issueRelationSchema, input);
  if (data.issueId === data.relatedIssueId)
    throw new CommandError("validation", "An issue can't relate to itself", "relatedIssueId");
  try {
    return await run(ctx, async (tx) => {
      const actor = await loadActor(tx, workspaceId, ctx);
      await lockIssueGraph(tx, workspaceId);
      // Lock both rows in id order so two opposite requests can't deadlock.
      const locked = new Map<string, IssueRow>();
      for (const id of [data.issueId, data.relatedIssueId].sort())
        locked.set(id, await lockIssue(tx, workspaceId, id));
      const a = locked.get(data.issueId) as IssueRow;
      const b = locked.get(data.relatedIssueId) as IssueRow;
      authorize(actor, "issue.write", { teamId: a.teamId });
      authorize(actor, "issue.read", { teamId: b.teamId });
      // A link shows on both issues, so neither may be archived.
      refuseArchived(a);
      refuseArchived(b);
      await requireRelationAllowed(tx, workspaceId, a.id, b.id, data.type);
      const [rel] = await tx
        .insert(schema.issueRelation)
        .values({ ...data, workspaceId })
        .returning();
      if (!rel) throw new Error("insert failed");
      const history = {
        id: newId(),
        workspaceId,
        issueId: a.id,
        actorId: ctx.principalId,
        kind: "relation",
        changes: { relation: { from: null, to: { type: rel.type, issueId: b.id } } },
      };
      await tx.insert(schema.issueHistory).values(history);
      await appendSyncActions(
        tx,
        workspaceId,
        ctx.principalId,
        [
          {
            model: MODELS.issueRelation,
            modelId: rel.id,
            action: "I",
            syncGroups: [...new Set([groups.team(a.teamId), groups.team(b.teamId)])],
            data: toSyncedRelation(rel),
          },
          historyAction(workspaceId, a.teamId, history),
        ],
        ctx.clientTxId ?? null,
      );
      return toSyncedRelation(rel);
    });
  } catch (e) {
    if (isUniqueViolation(e))
      throw new CommandError("conflict", "These issues are already related");
    throw e;
  }
}

/** Anyone who can see either side may remove a link (both teams see it). */
export async function deleteIssueRelation(
  ctx: CommandContext,
  workspaceId: string,
  relationId: string,
) {
  return run(ctx, async (tx) => {
    const actor = await loadActor(tx, workspaceId, ctx);
    await lockIssueGraph(tx, workspaceId);
    const [rel] = await tx
      .select()
      .from(schema.issueRelation)
      .where(
        and(
          eq(schema.issueRelation.id, relationId),
          eq(schema.issueRelation.workspaceId, workspaceId),
        ),
      )
      .for("update");
    if (!rel) throw new CommandError("not_found", "Relation not found");
    const relGroups = await relationGroups(tx, [rel]);
    const teams = relGroups(rel).map((g) => g.slice("team:".length));
    if (!teams.some((teamId) => actor.teamIds.has(teamId)))
      throw new CommandError("not_found", "Relation not found");
    await tx.delete(schema.issueRelation).where(eq(schema.issueRelation.id, relationId));
    await appendSyncActions(
      tx,
      workspaceId,
      ctx.principalId,
      [
        {
          model: MODELS.issueRelation,
          modelId: relationId,
          action: "D",
          syncGroups: relGroups(rel),
        },
      ],
      ctx.clientTxId ?? null,
    );
  });
}

/**
 * Resolve ENG-123 (or an alias from before a team move) to an issue the actor can see. Archived
 * issues resolve too, marked by `archivedAt`: they aren't in the replica, so a link to one
 * needs the server to show it read-only (IS12).
 */
export async function findIssueByIdentifier(
  ctx: CommandContext,
  workspaceId: string,
  identifier: string,
) {
  const m = /^([A-Za-z][A-Za-z0-9]{1,4})-(\d{1,9})$/.exec(identifier.trim());
  if (!m) throw new CommandError("not_found", "Issue not found");
  const key = (m[1] as string).toUpperCase();
  const number = Number(m[2]);
  const actor = await loadActor(ctx.db, workspaceId, ctx);
  const [direct] = await ctx.db
    .select({ issue: schema.issue })
    .from(schema.issue)
    .innerJoin(schema.team, eq(schema.team.id, schema.issue.teamId))
    .where(
      and(
        eq(schema.issue.workspaceId, workspaceId),
        // A key from before a rename still names the team (T3).
        or(eq(schema.team.key, key), sql`${key} = any(${schema.team.previousKeys})`),
        eq(schema.issue.number, number),
        isNull(schema.issue.deletedAt),
      ),
    );
  let issue = direct?.issue;
  if (!issue) {
    const [alias] = await ctx.db
      .select({ issue: schema.issue })
      .from(schema.issueIdentifierAlias)
      .innerJoin(schema.issue, eq(schema.issue.id, schema.issueIdentifierAlias.issueId))
      .where(
        and(
          eq(schema.issueIdentifierAlias.workspaceId, workspaceId),
          eq(schema.issueIdentifierAlias.identifier, `${key}-${number}`),
          isNull(schema.issue.deletedAt),
        ),
      );
    issue = alias?.issue;
  }
  if (!issue || !actor.teamIds.has(issue.teamId))
    throw new CommandError("not_found", "Issue not found");
  return { ...toSyncedIssue(issue), archivedAt: issue.archivedAt?.toISOString() ?? null };
}
