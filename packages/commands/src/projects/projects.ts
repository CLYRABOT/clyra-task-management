import { schema } from "@clyra/db";
import {
  type CreateMilestoneInput,
  type CreateProjectInput,
  createMilestoneSchema,
  createProjectSchema,
  newId,
  type ProjectDependencyInput,
  type ProjectHistoryEntry,
  type ProjectLabelInput,
  type ProjectLabelPatch,
  type ProjectStatus,
  periodEnd,
  projectDependencySchema,
  projectLabelPatchSchema,
  projectLabelSchema,
  type UpdateMilestoneInput,
  type UpdateProjectInput,
  updateMilestoneSchema,
  updateProjectSchema,
} from "@clyra/domain";
import {
  isEmptyDoc,
  jsonToMarkdown,
  jsonToYUpdate,
  parseDocJSON,
  richDocName,
} from "@clyra/richtext";
import { and, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { isUniqueViolation } from "../shared/access.ts";
import { autoSubscribe } from "../shared/auto-subscribe.ts";
import type { CommandContext, Tx } from "../shared/context.ts";
import { CommandError } from "../shared/errors.ts";
import {
  MODELS,
  toSyncedMilestone,
  toSyncedProject,
  toSyncedProjectDependency,
  toSyncedProjectLabel,
  toSyncedProjectUpdate,
  toSyncedProjectUpdateReaction,
} from "../shared/models.ts";
import { emit } from "../shared/outbox.ts";
import { type Actor, authorize, can, loadActor } from "../shared/policy.ts";
import { appendSyncActions, groups, type PendingAction } from "../shared/sync.ts";
import { parse } from "../shared/validate.ts";

type ProjectRow = typeof schema.project.$inferSelect;
type HistoryKind = ProjectHistoryEntry["kind"];
type Changes = Record<string, { from: unknown; to: unknown }>;
type Links = { teamIds: string[]; memberIds: string[]; labelIds: string[] };

const teamGroups = (teamIds: readonly string[]) => teamIds.map(groups.team);

/**
 * The lead, if they can see the project: any workspace member may be named lead, but only
 * someone on one of its teams is subscribed (and so later notified) about it.
 */
async function leadWhoCanSee(
  tx: Tx,
  workspaceId: string,
  leadId: string | null,
  teamIds: readonly string[],
): Promise<string | null> {
  if (!leadId) return null;
  const lead = await loadActor(tx, workspaceId, leadId);
  return can(lead, "project.read", { teamIds: [...teamIds] }) ? leadId : null;
}

// Names are unique per workspace (as in Linear), so a taken name may belong to a project in a
// private team the user can't see; the conflict reveals only that the name is in use.
const nameTaken = (e: unknown): never => {
  if (isUniqueViolation(e, "project_workspace_name_uq"))
    throw new CommandError("conflict", "A project with this name already exists", "name");
  if (isUniqueViolation(e, "project_milestone_pkey"))
    throw new CommandError("conflict", "A milestone with this id already exists", "milestones");
  throw e;
};

/**
 * Turn "not found" from a lookup into a field error; anything else (a deadlock, a lost
 * connection) passes through so the caller's retry logic still sees it.
 */
const notFoundAs =
  (message: string, field?: string, code: "validation" | "not_found" = "validation") =>
  (e: unknown): never => {
    if (e instanceof CommandError && e.code === "not_found")
      throw new CommandError(code, message, field);
    throw e;
  };

async function linksOf(tx: Tx, projectId: string): Promise<Links> {
  // One after another: a transaction is one connection, which can't run queries in parallel.
  const teams = await tx
    .select({ id: schema.projectTeam.teamId })
    .from(schema.projectTeam)
    .where(eq(schema.projectTeam.projectId, projectId));
  const members = await tx
    .select({ id: schema.projectMember.userId })
    .from(schema.projectMember)
    .where(eq(schema.projectMember.projectId, projectId));
  const labels = await tx
    .select({ id: schema.projectLabelLink.labelId })
    .from(schema.projectLabelLink)
    .where(eq(schema.projectLabelLink.projectId, projectId));
  const sorted = (rows: { id: string }[]) => rows.map((r) => r.id).sort();
  return { teamIds: sorted(teams), memberIds: sorted(members), labelIds: sorted(labels) };
}

/**
 * A live project of this workspace, row-locked (`update`) or share-locked (`share`), with its
 * links. Invisible and missing projects look the same.
 */
export async function lockProject(
  tx: Tx,
  actor: Actor,
  projectId: string,
  mode: "update" | "share" = "update",
): Promise<{ project: ProjectRow; links: Links }> {
  const [project] = await tx
    .select()
    .from(schema.project)
    .where(
      and(
        eq(schema.project.id, projectId),
        eq(schema.project.workspaceId, actor.workspaceId),
        isNull(schema.project.deletedAt),
      ),
    )
    .for(mode);
  if (!project) throw new CommandError("not_found", "Project not found");
  const links = await linksOf(tx, projectId);
  if (!can(actor, "project.read", { teamIds: links.teamIds }))
    throw new CommandError("not_found", "Project not found");
  return { project, links };
}

/** One line in the project's activity feed. */
async function recordHistory(
  tx: Tx,
  workspaceId: string,
  projectId: string,
  actorId: string,
  kind: HistoryKind,
  changes: Changes = {},
) {
  await tx
    .insert(schema.projectHistory)
    .values({ id: newId(), workspaceId, projectId, actorId, kind, changes });
}

const planned = (date: string | null, resolution: string | null) =>
  date ? { date, resolution: resolution ?? "day" } : null;

/** Field-level from/to between two versions of a project, for its activity feed. */
function projectChanges(prev: ProjectRow, prevLinks: Links, next: ProjectRow, links: Links) {
  const changes: Changes = {};
  const put = (field: string, from: unknown, to: unknown) => {
    if (JSON.stringify(from) !== JSON.stringify(to)) changes[field] = { from, to };
  };
  for (const f of ["name", "summary", "icon", "color", "status", "priority", "leadId"] as const)
    put(f, prev[f], next[f]);
  put(
    "startDate",
    planned(prev.startDate, prev.startDateResolution),
    planned(next.startDate, next.startDateResolution),
  );
  put(
    "targetDate",
    planned(prev.targetDate, prev.targetDateResolution),
    planned(next.targetDate, next.targetDateResolution),
  );
  put("teamIds", prevLinks.teamIds, links.teamIds);
  put("memberIds", prevLinks.memberIds, links.memberIds);
  put("labelIds", prevLinks.labelIds, links.labelIds);
  return changes;
}

/** Lead and members must belong to the workspace. */
async function requireMembers(tx: Tx, workspaceId: string, ids: string[], field: string) {
  const unique = [...new Set(ids)];
  if (unique.length === 0) return;
  const found = await tx
    .select({ id: schema.member.principalId })
    .from(schema.member)
    .where(
      and(
        eq(schema.member.workspaceId, workspaceId),
        inArray(schema.member.principalId, unique),
        eq(schema.member.status, "active"),
      ),
    );
  if (found.length !== unique.length)
    throw new CommandError("validation", "Someone picked isn't in this workspace", field);
}

/** Every id is a project label of this workspace (initiatives use the same labels). */
export async function requireProjectLabels(tx: Tx, workspaceId: string, ids: string[]) {
  const unique = [...new Set(ids)];
  if (unique.length === 0) return;
  const found = await tx
    .select({ id: schema.projectLabel.id })
    .from(schema.projectLabel)
    .where(
      and(
        eq(schema.projectLabel.workspaceId, workspaceId),
        inArray(schema.projectLabel.id, unique),
      ),
    );
  if (found.length !== unique.length)
    throw new CommandError("validation", "A label wasn't found", "labelIds");
}

/** Status changes stamp when work started and when it ended (completed or canceled). */
function statusTimestamps(prev: ProjectRow | null, status: ProjectStatus, now: Date) {
  return {
    startedAt:
      status === "started" || status === "completed"
        ? (prev?.startedAt ?? now)
        : (prev?.startedAt ?? null),
    completedAt: status === "completed" ? (prev?.completedAt ?? now) : null,
    canceledAt: status === "canceled" ? (prev?.canceledAt ?? now) : null,
  };
}

/**
 * Serializes changes to the dependency graph of a workspace's projects, so two concurrent edits
 * (A blocked by B, B blocked by A) can't each pass the loop check.
 */
async function lockProjectGraph(tx: Tx, workspaceId: string) {
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${`project-graph:${workspaceId}`}, 0))`,
  );
}

/** "`projectId` blocked by `blockedById`" must not close a loop. Callers hold the graph lock. */
async function requireNoDependencyLoop(
  tx: Tx,
  workspaceId: string,
  projectId: string,
  blockedById: string,
) {
  if (projectId === blockedById)
    throw new CommandError("validation", "A project can't depend on itself", "blockedById");
  // If projectId already (transitively) blocks blockedById, the new edge closes a loop.
  const loop = await tx.execute<{ id: string }>(sql`
    with recursive chain(id, depth) as (
      select blocked_by_id, 1 from project_dependency
        where project_id = ${blockedById} and workspace_id = ${workspaceId}
      union
      select d.blocked_by_id, chain.depth + 1 from project_dependency d
        join chain on d.project_id = chain.id
        where chain.depth < 200
    )
    select id from chain where id = ${projectId} limit 1`);
  if (loop.rows.length)
    throw new CommandError("conflict", "That would make a loop of dependencies", "blockedById");
}

/** A dependency is visible to both projects' teams. */
async function dependencyGroups(tx: Tx, projectIds: string[]): Promise<Map<string, string[]>> {
  const rows = projectIds.length
    ? await tx
        .select({ projectId: schema.projectTeam.projectId, teamId: schema.projectTeam.teamId })
        .from(schema.projectTeam)
        .where(inArray(schema.projectTeam.projectId, [...new Set(projectIds)]))
    : [];
  const byProject = new Map<string, string[]>();
  for (const r of rows)
    byProject.set(r.projectId, [...(byProject.get(r.projectId) ?? []), r.teamId]);
  return byProject;
}

function groupsForDependency(
  byProject: Map<string, string[]>,
  d: { projectId: string; blockedById: string },
) {
  return [
    ...new Set([...(byProject.get(d.projectId) ?? []), ...(byProject.get(d.blockedById) ?? [])]),
  ].map(groups.team);
}

/** The rich description as stored: schema-checked JSON, its markdown copy, and its Yjs seed. */
function checkedDescription(raw: Record<string, unknown> | null | undefined) {
  if (!raw) return null;
  try {
    const json = parseDocJSON(raw);
    if (isEmptyDoc(json)) return null;
    return { markdown: jsonToMarkdown(json), state: jsonToYUpdate(json) };
  } catch {
    throw new CommandError("validation", "The description can't be saved", "description");
  }
}

export async function createProject(
  ctx: CommandContext,
  workspaceId: string,
  input: CreateProjectInput,
) {
  const data = parse(createProjectSchema, input);
  const description = checkedDescription(data.description);
  const teamIds = [...new Set(data.teamIds)].sort();
  return ctx.db
    .transaction(async (tx) => {
      const actor = await loadActor(tx, workspaceId, ctx);
      // Private teams you are not on count as missing, so their existence stays hidden.
      if (!teamIds.every((t) => actor.teamIds.has(t)))
        throw new CommandError("validation", "A team wasn't found", "teamIds");
      authorize(actor, "project.create", { teamIds });
      const memberIds = [...new Set(data.memberIds)].sort();
      const labelIds = [...new Set(data.labelIds)].sort();
      await requireMembers(
        tx,
        workspaceId,
        [...memberIds, ...(data.leadId ? [data.leadId] : [])],
        "memberIds",
      );
      await requireProjectLabels(tx, workspaceId, labelIds);

      const [existing] = await tx
        .select({ id: schema.project.id })
        .from(schema.project)
        .where(eq(schema.project.id, data.id));
      if (existing) throw new CommandError("conflict", "This project already exists", "id");

      // New projects go to the top of the list.
      const [top] = await tx
        .select({ min: sql<number | null>`min(${schema.project.sortOrder})` })
        .from(schema.project)
        .where(eq(schema.project.workspaceId, workspaceId));
      const now = new Date();
      const [project] = await tx
        .insert(schema.project)
        .values({
          id: data.id,
          workspaceId,
          name: data.name,
          summary: data.summary || null,
          description: description?.markdown ?? null,
          icon: data.icon ?? null,
          color: data.color?.toLowerCase() ?? null,
          status: data.status,
          priority: data.priority,
          leadId: data.leadId ?? null,
          creatorId: ctx.principalId,
          startDate: data.startDate?.date ?? null,
          startDateResolution: data.startDate?.resolution ?? null,
          targetDate: data.targetDate?.date ?? null,
          targetDateResolution: data.targetDate?.resolution ?? null,
          sortOrder: (top?.min ?? 1) - 1,
          ...statusTimestamps(null, data.status, now),
          createdAt: now,
          updatedAt: now,
        })
        .returning();
      if (!project) throw new Error("insert failed");
      await tx
        .insert(schema.projectTeam)
        .values(teamIds.map((teamId) => ({ projectId: project.id, teamId, workspaceId })));
      if (memberIds.length)
        await tx
          .insert(schema.projectMember)
          .values(memberIds.map((userId) => ({ projectId: project.id, userId, workspaceId })));
      if (labelIds.length)
        await tx
          .insert(schema.projectLabelLink)
          .values(labelIds.map((labelId) => ({ projectId: project.id, labelId, workspaceId })));
      if (description)
        await tx.insert(schema.richDoc).values({
          name: richDocName({ kind: "project", id: project.id, field: "description" }),
          workspaceId,
          state: description.state,
        });

      const milestones = data.milestones.length
        ? await tx
            .insert(schema.projectMilestone)
            .values(
              data.milestones.map((m, i) => ({
                id: m.id,
                workspaceId,
                projectId: project.id,
                name: m.name,
                description: m.description || null,
                targetDate: m.targetDate?.date ?? null,
                targetDateResolution: m.targetDate?.resolution ?? null,
                sortOrder: i,
                createdAt: now,
                updatedAt: now,
              })),
            )
            .returning()
        : [];

      const blockedByIds = [...new Set(data.blockedByIds)];
      const dependencies: (typeof schema.projectDependency.$inferSelect)[] = [];
      if (blockedByIds.length) {
        await lockProjectGraph(tx, workspaceId);
        for (const blockedById of blockedByIds) {
          await lockProject(tx, actor, blockedById, "share").catch(
            notFoundAs("A blocking project wasn't found", "blockedByIds"),
          );
          // A brand-new project blocks nothing yet, so no loop is possible; still checked for self.
          await requireNoDependencyLoop(tx, workspaceId, project.id, blockedById);
        }
        dependencies.push(
          ...(await tx
            .insert(schema.projectDependency)
            .values(
              blockedByIds.map((blockedById) => ({
                id: newId(),
                workspaceId,
                projectId: project.id,
                blockedById,
              })),
            )
            .returning()),
        );
      }

      const links = { teamIds, memberIds, labelIds };
      const g = teamGroups(teamIds);
      const byProject = await dependencyGroups(tx, [project.id, ...blockedByIds]);
      await appendSyncActions(
        tx,
        workspaceId,
        ctx.principalId,
        [
          {
            model: MODELS.project,
            modelId: project.id,
            action: "I",
            syncGroups: g,
            data: toSyncedProject(project, links),
          },
          ...milestones.map((m) => ({
            model: MODELS.projectMilestone,
            modelId: m.id,
            action: "I" as const,
            syncGroups: g,
            data: toSyncedMilestone(m),
          })),
          ...dependencies.map((d) => ({
            model: MODELS.projectDependency,
            modelId: d.id,
            action: "I" as const,
            syncGroups: groupsForDependency(byProject, d),
            data: toSyncedProjectDependency(d),
          })),
          ...(await autoSubscribe(tx, workspaceId, { kind: "project", projectId: project.id }, [
            { userId: ctx.principalId, reason: "creator" },
            {
              userId: await leadWhoCanSee(tx, workspaceId, project.leadId, teamIds),
              reason: "lead",
            },
          ])),
        ],
        ctx.clientTxId ?? null,
      );
      await recordHistory(tx, workspaceId, project.id, ctx.principalId, "created");
      for (const d of dependencies)
        await recordDependency(tx, d, ctx.principalId, "dependency_added");
      await emit(tx, workspaceId, ctx.principalId, [
        {
          topic: "project.created",
          payload: { projectId: project.id, teamIds, leadId: project.leadId },
        },
      ]);
      return toSyncedProject(project, links);
    })
    .catch(nameTaken);
}

/** Replace a project's links of one kind with `next`; returns whether anything changed. */
async function setLinks(
  tx: Tx,
  table: typeof schema.projectTeam | typeof schema.projectMember | typeof schema.projectLabelLink,
  column: "teamId" | "userId" | "labelId",
  project: ProjectRow,
  prev: string[],
  next: string[],
): Promise<boolean> {
  const add = next.filter((id) => !prev.includes(id));
  const remove = prev.filter((id) => !next.includes(id));
  if (add.length === 0 && remove.length === 0) return false;
  // biome-ignore lint/suspicious/noExplicitAny: the three link tables share this shape
  const t = table as any;
  if (remove.length)
    await tx.delete(t).where(and(eq(t.projectId, project.id), inArray(t[column], remove)));
  if (add.length)
    await tx.insert(t).values(
      add.map((id) => ({
        projectId: project.id,
        [column]: id,
        workspaceId: project.workspaceId,
      })),
    );
  return true;
}

export async function updateProject(
  ctx: CommandContext,
  workspaceId: string,
  projectId: string,
  input: UpdateProjectInput,
) {
  const patch = parse(updateProjectSchema, input);
  return ctx.db
    .transaction(async (tx) => {
      const actor = await loadActor(tx, workspaceId, ctx);
      // A team change re-sends the project's dependencies; the graph lock keeps a concurrent
      // dependency delete from committing in between (taken before the row lock, as elsewhere).
      if (patch.teamIds) await lockProjectGraph(tx, workspaceId);
      const { project: prev, links: prevLinks } = await lockProject(tx, actor, projectId);
      authorize(actor, "project.write", { teamIds: prevLinks.teamIds });

      // Teams the editor can't see (private ones they aren't on, T8) aren't in their picker, so a
      // list without them means "leave those alone", not "remove them".
      const hidden = prevLinks.teamIds.filter((t) => !actor.teamIds.has(t));
      const teamIds = patch.teamIds
        ? [...new Set([...patch.teamIds, ...hidden])].sort()
        : prevLinks.teamIds;
      const memberIds = patch.memberIds
        ? [...new Set(patch.memberIds)].sort()
        : prevLinks.memberIds;
      const labelIds = patch.labelIds ? [...new Set(patch.labelIds)].sort() : prevLinks.labelIds;
      const addedTeams = teamIds.filter((t) => !prevLinks.teamIds.includes(t));
      const removedTeams = prevLinks.teamIds.filter((t) => !teamIds.includes(t));
      // You can only share a project with teams you can see, and only stop sharing with them too.
      if (![...addedTeams, ...removedTeams].every((t) => actor.teamIds.has(t)))
        throw new CommandError("validation", "A team wasn't found", "teamIds");
      if (removedTeams.length) {
        const [inUse] = await tx
          .select({ id: schema.issue.id })
          .from(schema.issue)
          .where(
            and(
              eq(schema.issue.projectId, projectId),
              inArray(schema.issue.teamId, removedTeams),
              isNull(schema.issue.deletedAt),
            ),
          )
          .limit(1);
        if (inUse)
          throw new CommandError(
            "conflict",
            "That team still has issues in this project; move them out first",
            "teamIds",
          );
      }
      if (patch.memberIds || patch.leadId)
        await requireMembers(
          tx,
          workspaceId,
          [...(patch.memberIds ?? []), ...(patch.leadId ? [patch.leadId] : [])],
          "memberIds",
        );
      if (patch.labelIds) await requireProjectLabels(tx, workspaceId, labelIds);
      const start =
        patch.startDate === undefined
          ? prev.startDate
            ? { date: prev.startDate, resolution: prev.startDateResolution ?? "day" }
            : null
          : patch.startDate;
      const target =
        patch.targetDate === undefined
          ? prev.targetDate
            ? { date: prev.targetDate, resolution: prev.targetDateResolution ?? "day" }
            : null
          : patch.targetDate;
      if (start && target && start.date > periodEnd(target.date, target.resolution))
        throw new CommandError(
          "validation",
          "The start can't be after the target date",
          "startDate",
        );

      const now = new Date();
      const set: Partial<typeof schema.project.$inferInsert> = { updatedAt: now };
      if (patch.name !== undefined) set.name = patch.name;
      if (patch.summary !== undefined) set.summary = patch.summary || null;
      if (patch.icon !== undefined) set.icon = patch.icon;
      if (patch.color !== undefined) set.color = patch.color?.toLowerCase() ?? null;
      if (patch.priority !== undefined) set.priority = patch.priority;
      if (patch.leadId !== undefined) set.leadId = patch.leadId;
      if (patch.sortOrder !== undefined) set.sortOrder = patch.sortOrder;
      if (patch.startDate !== undefined) {
        set.startDate = patch.startDate?.date ?? null;
        set.startDateResolution = patch.startDate?.resolution ?? null;
      }
      if (patch.targetDate !== undefined) {
        set.targetDate = patch.targetDate?.date ?? null;
        set.targetDateResolution = patch.targetDate?.resolution ?? null;
      }
      if (patch.status !== undefined && patch.status !== prev.status) {
        set.status = patch.status;
        Object.assign(set, statusTimestamps(prev, patch.status, now));
      }

      const [next] = await tx
        .update(schema.project)
        .set(set)
        .where(eq(schema.project.id, projectId))
        .returning();
      if (!next) throw new Error("update failed");
      const teamsChanged = await setLinks(
        tx,
        schema.projectTeam,
        "teamId",
        prev,
        prevLinks.teamIds,
        teamIds,
      );
      const membersChanged = await setLinks(
        tx,
        schema.projectMember,
        "userId",
        prev,
        prevLinks.memberIds,
        memberIds,
      );
      const labelsChanged = await setLinks(
        tx,
        schema.projectLabelLink,
        "labelId",
        prev,
        prevLinks.labelIds,
        labelIds,
      );
      const links = { teamIds, memberIds, labelIds };
      const synced = toSyncedProject(next, links);

      const actions: PendingAction[] = [];
      if (teamsChanged) {
        // Like an issue changing team: teams that lose the project drop it; every team that has
        // it gets the full row. A client in both applies D then I and keeps it.
        if (removedTeams.length)
          actions.push({
            model: MODELS.project,
            modelId: projectId,
            action: "D",
            syncGroups: teamGroups(removedTeams),
          });
        actions.push({
          model: MODELS.project,
          modelId: projectId,
          action: "I",
          syncGroups: teamGroups(teamIds),
          data: synced,
        });
        // Teams that gain the project get what hangs off it.
        if (addedTeams.length) {
          const milestones = await tx
            .select()
            .from(schema.projectMilestone)
            .where(eq(schema.projectMilestone.projectId, projectId));
          for (const m of milestones)
            actions.push({
              model: MODELS.projectMilestone,
              modelId: m.id,
              action: "I",
              syncGroups: teamGroups(teamIds),
              data: toSyncedMilestone(m),
            });
          const updates = await tx
            .select()
            .from(schema.projectUpdate)
            .where(eq(schema.projectUpdate.projectId, projectId));
          for (const u of updates)
            actions.push({
              model: MODELS.projectUpdate,
              modelId: u.id,
              action: "I",
              syncGroups: teamGroups(teamIds),
              data: toSyncedProjectUpdate(u),
            });
          const reactions = await tx
            .select()
            .from(schema.projectUpdateReaction)
            .where(eq(schema.projectUpdateReaction.projectId, projectId));
          for (const r of reactions)
            actions.push({
              model: MODELS.projectUpdateReaction,
              modelId: r.id,
              action: "I",
              syncGroups: teamGroups(teamIds),
              data: toSyncedProjectUpdateReaction(r),
            });
          const deps = await tx
            .select()
            .from(schema.projectDependency)
            .where(
              or(
                eq(schema.projectDependency.projectId, projectId),
                eq(schema.projectDependency.blockedById, projectId),
              ),
            );
          const byProject = await dependencyGroups(
            tx,
            deps.flatMap((d) => [d.projectId, d.blockedById]),
          );
          for (const d of deps)
            actions.push({
              model: MODELS.projectDependency,
              modelId: d.id,
              action: "I",
              syncGroups: [
                ...new Set([...groupsForDependency(byProject, d), ...teamGroups(removedTeams)]),
              ],
              data: toSyncedProjectDependency(d),
            });
        }
      } else {
        // Only what changed travels, so concurrent edits to other fields aren't clobbered.
        const was = toSyncedProject(prev, prevLinks) as Record<string, unknown>;
        const data: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(synced))
          if (JSON.stringify(v) !== JSON.stringify(was[k])) data[k] = v;
        if (!membersChanged) delete data.memberIds;
        if (!labelsChanged) delete data.labelIds;
        if (Object.keys(data).some((k) => k !== "updatedAt"))
          actions.push({
            model: MODELS.project,
            modelId: projectId,
            action: "U",
            syncGroups: teamGroups(teamIds),
            data,
          });
      }
      const changes = projectChanges(prev, prevLinks, next, links);
      if (Object.keys(changes).length)
        await recordHistory(tx, workspaceId, projectId, ctx.principalId, "updated", changes);
      if (next.leadId && next.leadId !== prev.leadId)
        actions.push(
          ...(await autoSubscribe(tx, workspaceId, { kind: "project", projectId }, [
            { userId: await leadWhoCanSee(tx, workspaceId, next.leadId, teamIds), reason: "lead" },
          ])),
        );
      if (actions.length) {
        await appendSyncActions(tx, workspaceId, ctx.principalId, actions, ctx.clientTxId ?? null);
        await emit(tx, workspaceId, ctx.principalId, [
          { topic: "project.updated", payload: { projectId, teamIds, fields: Object.keys(patch) } },
        ]);
      }
      return synced;
    })
    .catch(nameTaken);
}

/**
 * Delete a project (soft). Its issues and milestones keep their link for a later restore;
 * dependencies are removed. Clients drop the project, its milestones and dependencies.
 */
export async function deleteProject(ctx: CommandContext, workspaceId: string, projectId: string) {
  return ctx.db.transaction(async (tx) => {
    const actor = await loadActor(tx, workspaceId, ctx);
    await lockProjectGraph(tx, workspaceId);
    const { links } = await lockProject(tx, actor, projectId);
    authorize(actor, "project.write", { teamIds: links.teamIds });
    const now = new Date();
    await tx
      .update(schema.project)
      .set({ deletedAt: now, updatedAt: now })
      .where(eq(schema.project.id, projectId));
    const milestones = await tx
      .select({ id: schema.projectMilestone.id })
      .from(schema.projectMilestone)
      .where(eq(schema.projectMilestone.projectId, projectId));
    const updates = await tx
      .select({ id: schema.projectUpdate.id })
      .from(schema.projectUpdate)
      .where(eq(schema.projectUpdate.projectId, projectId));
    const deps = await tx
      .select()
      .from(schema.projectDependency)
      .where(
        or(
          eq(schema.projectDependency.projectId, projectId),
          eq(schema.projectDependency.blockedById, projectId),
        ),
      );
    const byProject = await dependencyGroups(
      tx,
      deps.flatMap((d) => [d.projectId, d.blockedById]),
    );
    // Dependencies go for good: one pointing at a deleted project would come back in bootstraps
    // and block loop checks with nothing visible to explain it.
    // Initiatives stop counting it (their rows sync to every member, the project's don't).
    const initiativeLinks = await tx
      .delete(schema.initiativeProject)
      .where(eq(schema.initiativeProject.projectId, projectId))
      .returning({ id: schema.initiativeProject.id });
    for (const d of deps) await recordDependency(tx, d, ctx.principalId, "dependency_removed");
    if (deps.length)
      await tx.delete(schema.projectDependency).where(
        inArray(
          schema.projectDependency.id,
          deps.map((d) => d.id),
        ),
      );
    const g = teamGroups(links.teamIds);
    await appendSyncActions(
      tx,
      workspaceId,
      ctx.principalId,
      [
        ...initiativeLinks.map((l) => ({
          model: MODELS.initiativeProject,
          modelId: l.id,
          action: "D" as const,
          syncGroups: [groups.members(workspaceId)],
        })),
        ...deps.map((d) => ({
          model: MODELS.projectDependency,
          modelId: d.id,
          action: "D" as const,
          syncGroups: groupsForDependency(byProject, d),
        })),
        ...milestones.map((m) => ({
          model: MODELS.projectMilestone,
          modelId: m.id,
          action: "D" as const,
          syncGroups: g,
        })),
        // Reactions go with their update on clients (the replica drops them by project).
        ...updates.map((u) => ({
          model: MODELS.projectUpdate,
          modelId: u.id,
          action: "D" as const,
          syncGroups: g,
        })),
        { model: MODELS.project, modelId: projectId, action: "D", syncGroups: g },
      ],
      ctx.clientTxId ?? null,
    );
    await emit(tx, workspaceId, ctx.principalId, [
      { topic: "project.deleted", payload: { projectId, teamIds: links.teamIds } },
    ]);
  });
}

export async function createMilestone(
  ctx: CommandContext,
  workspaceId: string,
  input: CreateMilestoneInput,
) {
  const data = parse(createMilestoneSchema, input);
  return ctx.db
    .transaction(async (tx) => {
      const actor = await loadActor(tx, workspaceId, ctx);
      // Share lock: milestones can be added side by side; the project can't change teams meanwhile.
      const { links } = await lockProject(tx, actor, data.projectId, "share");
      authorize(actor, "project.write", { teamIds: links.teamIds });
      const [last] = await tx
        .select({ max: sql<number | null>`max(${schema.projectMilestone.sortOrder})` })
        .from(schema.projectMilestone)
        .where(eq(schema.projectMilestone.projectId, data.projectId));
      const [m] = await tx
        .insert(schema.projectMilestone)
        .values({
          id: data.id,
          workspaceId,
          projectId: data.projectId,
          name: data.name,
          description: data.description || null,
          targetDate: data.targetDate?.date ?? null,
          targetDateResolution: data.targetDate?.resolution ?? null,
          sortOrder: (last?.max ?? -1) + 1,
        })
        .returning();
      if (!m) throw new Error("insert failed");
      await recordHistory(tx, workspaceId, m.projectId, ctx.principalId, "milestone_created", {
        milestone: { from: null, to: m.name },
      });
      await appendSyncActions(
        tx,
        workspaceId,
        ctx.principalId,
        [
          {
            model: MODELS.projectMilestone,
            modelId: m.id,
            action: "I",
            syncGroups: teamGroups(links.teamIds),
            data: toSyncedMilestone(m),
          },
        ],
        ctx.clientTxId ?? null,
      );
      return toSyncedMilestone(m);
    })
    .catch(nameTaken);
}

async function lockMilestone(tx: Tx, actor: Actor, milestoneId: string) {
  const [m] = await tx
    .select()
    .from(schema.projectMilestone)
    .where(
      and(
        eq(schema.projectMilestone.id, milestoneId),
        eq(schema.projectMilestone.workspaceId, actor.workspaceId),
      ),
    );
  if (!m) throw new CommandError("not_found", "Milestone not found");
  const { links } = await lockProject(tx, actor, m.projectId, "share").catch(
    notFoundAs("Milestone not found", undefined, "not_found"),
  );
  authorize(actor, "project.write", { teamIds: links.teamIds });
  const [locked] = await tx
    .select()
    .from(schema.projectMilestone)
    .where(eq(schema.projectMilestone.id, milestoneId))
    .for("update");
  if (!locked) throw new CommandError("not_found", "Milestone not found");
  return { milestone: locked, links };
}

export async function updateMilestone(
  ctx: CommandContext,
  workspaceId: string,
  milestoneId: string,
  input: UpdateMilestoneInput,
) {
  const patch = parse(updateMilestoneSchema, input);
  return ctx.db.transaction(async (tx) => {
    const actor = await loadActor(tx, workspaceId, ctx);
    const { milestone: prev, links } = await lockMilestone(tx, actor, milestoneId);
    const set: Partial<typeof schema.projectMilestone.$inferInsert> = { updatedAt: new Date() };
    if (patch.name !== undefined) set.name = patch.name;
    if (patch.description !== undefined) set.description = patch.description || null;
    if (patch.sortOrder !== undefined) set.sortOrder = patch.sortOrder;
    if (patch.targetDate !== undefined) {
      set.targetDate = patch.targetDate?.date ?? null;
      set.targetDateResolution = patch.targetDate?.resolution ?? null;
    }
    const [m] = await tx
      .update(schema.projectMilestone)
      .set(set)
      .where(eq(schema.projectMilestone.id, milestoneId))
      .returning();
    if (!m) throw new Error("update failed");
    const synced = toSyncedMilestone(m);
    const was = toSyncedMilestone(prev) as Record<string, unknown>;
    const data = Object.fromEntries(Object.entries(synced).filter(([k, v]) => v !== was[k]));
    // Reordering isn't worth a line in the feed; renames and new dates are.
    const changes: Changes = {};
    if (m.name !== prev.name) changes.name = { from: prev.name, to: m.name };
    if (m.targetDate !== prev.targetDate || m.targetDateResolution !== prev.targetDateResolution)
      changes.targetDate = {
        from: planned(prev.targetDate, prev.targetDateResolution),
        to: planned(m.targetDate, m.targetDateResolution),
      };
    if (Object.keys(changes).length)
      await recordHistory(tx, workspaceId, m.projectId, ctx.principalId, "milestone_updated", {
        milestone: { from: prev.name, to: m.name },
        ...changes,
      });
    await appendSyncActions(
      tx,
      workspaceId,
      ctx.principalId,
      [
        {
          model: MODELS.projectMilestone,
          modelId: m.id,
          action: "U",
          syncGroups: teamGroups(links.teamIds),
          data,
        },
      ],
      ctx.clientTxId ?? null,
    );
    return synced;
  });
}

/** Delete a milestone; its issues stay in the project, without a milestone. */
export async function deleteMilestone(
  ctx: CommandContext,
  workspaceId: string,
  milestoneId: string,
) {
  return ctx.db.transaction(async (tx) => {
    const actor = await loadActor(tx, workspaceId, ctx);
    const { milestone, links } = await lockMilestone(tx, actor, milestoneId);
    const detached = await tx
      .update(schema.issue)
      .set({ milestoneId: null, updatedAt: new Date() })
      .where(eq(schema.issue.milestoneId, milestoneId))
      .returning({
        id: schema.issue.id,
        teamId: schema.issue.teamId,
        updatedAt: schema.issue.updatedAt,
      });
    await tx.delete(schema.projectMilestone).where(eq(schema.projectMilestone.id, milestone.id));
    await recordHistory(
      tx,
      workspaceId,
      milestone.projectId,
      ctx.principalId,
      "milestone_deleted",
      {
        milestone: { from: milestone.name, to: null },
      },
    );
    await appendSyncActions(
      tx,
      workspaceId,
      ctx.principalId,
      [
        ...detached.map((i) => ({
          model: MODELS.issue,
          modelId: i.id,
          action: "U" as const,
          syncGroups: [groups.team(i.teamId)],
          data: { milestoneId: null, updatedAt: i.updatedAt.toISOString() },
        })),
        {
          model: MODELS.projectMilestone,
          modelId: milestoneId,
          action: "D",
          syncGroups: teamGroups(links.teamIds),
        },
      ],
      ctx.clientTxId ?? null,
    );
  });
}

export async function createProjectDependency(
  ctx: CommandContext,
  workspaceId: string,
  input: ProjectDependencyInput,
) {
  const data = parse(projectDependencySchema, input);
  try {
    return await ctx.db.transaction(async (tx) => {
      const actor = await loadActor(tx, workspaceId, ctx);
      await lockProjectGraph(tx, workspaceId);
      const { links } = await lockProject(tx, actor, data.projectId, "share");
      authorize(actor, "project.write", { teamIds: links.teamIds });
      await lockProject(tx, actor, data.blockedById, "share").catch(
        notFoundAs("That project wasn't found", "blockedById"),
      );
      await requireNoDependencyLoop(tx, workspaceId, data.projectId, data.blockedById);
      const [d] = await tx
        .insert(schema.projectDependency)
        .values({ ...data, workspaceId })
        .returning();
      if (!d) throw new Error("insert failed");
      await recordDependency(tx, d, ctx.principalId, "dependency_added");
      const byProject = await dependencyGroups(tx, [d.projectId, d.blockedById]);
      await appendSyncActions(
        tx,
        workspaceId,
        ctx.principalId,
        [
          {
            model: MODELS.projectDependency,
            modelId: d.id,
            action: "I",
            syncGroups: groupsForDependency(byProject, d),
            data: toSyncedProjectDependency(d),
          },
        ],
        ctx.clientTxId ?? null,
      );
      return toSyncedProjectDependency(d);
    });
  } catch (e) {
    if (isUniqueViolation(e)) throw new CommandError("conflict", "This dependency already exists");
    throw e;
  }
}

/** A dependency shows in both projects' feeds: "blocked by X" on one, "blocking Y" on the other. */
async function recordDependency(
  tx: Tx,
  d: typeof schema.projectDependency.$inferSelect,
  actorId: string,
  kind: "dependency_added" | "dependency_removed",
) {
  const edge = (id: string) =>
    kind === "dependency_added" ? { from: null, to: id } : { from: id, to: null };
  await recordHistory(tx, d.workspaceId, d.projectId, actorId, kind, {
    blockedById: edge(d.blockedById),
  });
  await recordHistory(tx, d.workspaceId, d.blockedById, actorId, kind, {
    blockingId: edge(d.projectId),
  });
}

/** Either side's editors may remove a dependency. */
export async function deleteProjectDependency(
  ctx: CommandContext,
  workspaceId: string,
  id: string,
) {
  return ctx.db.transaction(async (tx) => {
    const actor = await loadActor(tx, workspaceId, ctx);
    await lockProjectGraph(tx, workspaceId);
    const [d] = await tx
      .select()
      .from(schema.projectDependency)
      .where(
        and(
          eq(schema.projectDependency.id, id),
          eq(schema.projectDependency.workspaceId, workspaceId),
        ),
      )
      .for("update");
    if (!d) throw new CommandError("not_found", "Dependency not found");
    const byProject = await dependencyGroups(tx, [d.projectId, d.blockedById]);
    const editable = [d.projectId, d.blockedById].some((p) =>
      can(actor, "project.write", { teamIds: byProject.get(p) ?? [] }),
    );
    if (!editable) {
      const visible = [d.projectId, d.blockedById].some((p) =>
        can(actor, "project.read", { teamIds: byProject.get(p) ?? [] }),
      );
      throw visible
        ? new CommandError("forbidden", "You don't have permission to do this")
        : new CommandError("not_found", "Dependency not found");
    }
    await tx.delete(schema.projectDependency).where(eq(schema.projectDependency.id, id));
    await recordDependency(tx, d, ctx.principalId, "dependency_removed");
    await appendSyncActions(
      tx,
      workspaceId,
      ctx.principalId,
      [
        {
          model: MODELS.projectDependency,
          modelId: id,
          action: "D",
          syncGroups: groupsForDependency(byProject, d),
        },
      ],
      ctx.clientTxId ?? null,
    );
  });
}

/** Project labels are workspace-wide; any non-guest member may add one. */
export async function createProjectLabel(
  ctx: CommandContext,
  workspaceId: string,
  input: ProjectLabelInput,
) {
  const data = parse(projectLabelSchema, input);
  try {
    return await ctx.db.transaction(async (tx) => {
      const actor = await loadActor(tx, workspaceId, ctx);
      if (actor.role === "guest") throw new CommandError("forbidden", "Guests can't add labels");
      const [label] = await tx
        .insert(schema.projectLabel)
        .values({
          id: data.id,
          name: data.name,
          color: data.color.toLowerCase(),
          description: data.description || null,
          workspaceId,
        })
        .returning();
      if (!label) throw new Error("insert failed");
      await appendSyncActions(
        tx,
        workspaceId,
        ctx.principalId,
        [
          {
            model: MODELS.projectLabel,
            modelId: label.id,
            action: "I",
            syncGroups: [groups.workspace(workspaceId)],
            data: toSyncedProjectLabel(label),
          },
        ],
        ctx.clientTxId ?? null,
      );
      return toSyncedProjectLabel(label);
    });
  } catch (e) {
    if (isUniqueViolation(e))
      throw new CommandError("conflict", "A label with this name exists", "name");
    throw e;
  }
}

/**
 * For issues: a project an issue in `teamId` may join (live, visible, shared with that team), and
 * the milestone, which must belong to it. Share-locks the project so its teams can't change
 * until the issue is saved.
 */
export async function requireIssueProject(
  tx: Tx,
  actor: Actor,
  teamId: string,
  projectId: string,
  milestoneId: string | null,
) {
  const { links } = await lockProject(tx, actor, projectId, "share").catch(
    notFoundAs("Project not found", "projectId"),
  );
  if (!links.teamIds.includes(teamId))
    throw new CommandError(
      "validation",
      "This project isn't shared with the issue's team",
      "projectId",
    );
  if (milestoneId) {
    // Key share: a concurrent milestone delete waits, so the issue's foreign key can't break.
    const [m] = await tx
      .select({ projectId: schema.projectMilestone.projectId })
      .from(schema.projectMilestone)
      .where(eq(schema.projectMilestone.id, milestoneId))
      .for("key share");
    if (m?.projectId !== projectId)
      throw new CommandError(
        "validation",
        "That milestone isn't part of the project",
        "milestoneId",
      );
  }
  return links;
}

/**
 * Whether the project is shared with `teamId`, deleted or not (an issue keeps its link to a
 * deleted project); used when an issue changes team. The share lock holds the project's teams
 * still until the issue is written.
 */
export async function projectHasTeam(tx: Tx, projectId: string, teamId: string): Promise<boolean> {
  const [locked] = await tx
    .select({ id: schema.project.id })
    .from(schema.project)
    .where(eq(schema.project.id, projectId))
    .for("share");
  if (!locked) return false;
  const [row] = await tx
    .select({ teamId: schema.projectTeam.teamId })
    .from(schema.projectTeam)
    .where(and(eq(schema.projectTeam.projectId, projectId), eq(schema.projectTeam.teamId, teamId)));
  return Boolean(row);
}

/**
 * Write the markdown derived from a project's rich description into `project.description` (the
 * project counterpart of applyDescriptionSnapshot). Derived data: no permission check, no event.
 */
export async function applyProjectDescriptionSnapshot(
  ctx: CommandContext,
  workspaceId: string,
  projectId: string,
  markdown: string,
): Promise<boolean> {
  return ctx.db.transaction(async (tx) => {
    const [project] = await tx
      .select({ description: schema.project.description })
      .from(schema.project)
      .where(
        and(
          eq(schema.project.id, projectId),
          eq(schema.project.workspaceId, workspaceId),
          isNull(schema.project.deletedAt),
        ),
      )
      .for("update");
    const next = markdown === "" ? null : markdown;
    if (!project || (project.description ?? null) === next) return false;
    const links = await linksOf(tx, projectId);
    const now = new Date();
    await tx
      .update(schema.project)
      .set({ description: next, updatedAt: now })
      .where(eq(schema.project.id, projectId));
    await appendSyncActions(
      tx,
      workspaceId,
      ctx.principalId,
      [
        {
          model: MODELS.project,
          modelId: projectId,
          action: "U",
          syncGroups: teamGroups(links.teamIds),
          data: { description: next, updatedAt: now.toISOString() },
        },
      ],
      ctx.clientTxId ?? null,
    );
    return true;
  });
}

async function lockProjectLabel(tx: Tx, workspaceId: string, labelId: string) {
  const [label] = await tx
    .select()
    .from(schema.projectLabel)
    .where(
      and(eq(schema.projectLabel.id, labelId), eq(schema.projectLabel.workspaceId, workspaceId)),
    )
    .for("update");
  if (!label) throw new CommandError("not_found", "Label not found");
  return label;
}

/** Rename, recolour or describe a project label; any non-guest member may, as with creating. */
export async function updateProjectLabel(
  ctx: CommandContext,
  workspaceId: string,
  labelId: string,
  input: ProjectLabelPatch,
) {
  const patch = parse(projectLabelPatchSchema, input);
  try {
    return await ctx.db.transaction(async (tx) => {
      const actor = await loadActor(tx, workspaceId, ctx);
      if (actor.role === "guest") throw new CommandError("forbidden", "Guests can't edit labels");
      const prev = await lockProjectLabel(tx, workspaceId, labelId);
      const set = {
        ...patch,
        ...(patch.color && { color: patch.color.toLowerCase() }),
        ...(patch.description !== undefined && { description: patch.description || null }),
      };
      if (Object.keys(set).length === 0) return toSyncedProjectLabel(prev);
      const [label] = await tx
        .update(schema.projectLabel)
        .set(set)
        .where(eq(schema.projectLabel.id, labelId))
        .returning();
      if (!label) throw new Error("update failed");
      await appendSyncActions(
        tx,
        workspaceId,
        ctx.principalId,
        [
          {
            model: MODELS.projectLabel,
            modelId: labelId,
            action: "U",
            syncGroups: [groups.workspace(workspaceId)],
            data: set,
          },
        ],
        ctx.clientTxId ?? null,
      );
      return toSyncedProjectLabel(label);
    });
  } catch (e) {
    if (isUniqueViolation(e))
      throw new CommandError("conflict", "A label with this name exists", "name");
    throw e;
  }
}

/**
 * Delete a project label (owners and admins: it's shared by every project). It comes off every
 * project, and each changed project syncs its new label list to its teams.
 */
export async function deleteProjectLabel(
  ctx: CommandContext,
  workspaceId: string,
  labelId: string,
) {
  await ctx.db.transaction(async (tx) => {
    const actor = await loadActor(tx, workspaceId, ctx);
    if (actor.role !== "owner" && actor.role !== "admin")
      throw new CommandError("forbidden", "Only owners and admins can delete project labels");
    await lockProjectLabel(tx, workspaceId, labelId);
    const linked = await tx
      .select({ projectId: schema.projectLabelLink.projectId })
      .from(schema.projectLabelLink)
      .where(eq(schema.projectLabelLink.labelId, labelId));
    const changed: { id: string; links: Links }[] = [];
    for (const { projectId } of linked)
      changed.push({ id: projectId, links: await linksOf(tx, projectId) });
    await tx.delete(schema.projectLabel).where(eq(schema.projectLabel.id, labelId));
    await appendSyncActions(
      tx,
      workspaceId,
      ctx.principalId,
      [
        ...changed.map((p) => ({
          model: MODELS.project,
          modelId: p.id,
          action: "U" as const,
          syncGroups: teamGroups(p.links.teamIds),
          data: { labelIds: p.links.labelIds.filter((l) => l !== labelId) },
        })),
        {
          model: MODELS.projectLabel,
          modelId: labelId,
          action: "D",
          syncGroups: [groups.workspace(workspaceId)],
        },
      ],
      ctx.clientTxId ?? null,
    );
  });
}
