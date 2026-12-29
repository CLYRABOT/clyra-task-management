/**
 * SLAs (Settings → Issues → SLAs): the workspace switch and work week (in `workspace.features`),
 * the ordered rules (in `workspace.sla_rules`), applying them to issues, and the job that warns
 * people when a deadline gets close or passes.
 */
import { createHash } from "node:crypto";
import { type Database, schema } from "@clyra/db";
import {
  defaultSlaRules,
  issueFilterFacts,
  matchingSlaRule,
  newId,
  planSla,
  readSlaRules,
  readWorkspaceFeatures,
  type SlaFields,
  type SlaRule,
  slaHighRiskAt,
  slaRulesSchema,
  updateSlaSettingsSchema,
  type WorkflowStateType,
  type WorkWeek,
} from "@clyra/domain";
import { and, asc, eq, inArray, isNotNull, isNull, lte, or, sql } from "drizzle-orm";
import { audit } from "../audit/index.ts";
import { createNotifications } from "../notifications/index.ts";
import { requireRole } from "../shared/access.ts";
import type { CommandContext, Tx } from "../shared/context.ts";
import { MODELS, toSyncedIssue } from "../shared/models.ts";
import { appendSyncActions, groups, type PendingAction } from "../shared/sync.ts";
import { parse } from "../shared/validate.ts";

type Db = Tx | Database;
type IssueRow = typeof schema.issue.$inferSelect;

export type SlaConfig = { enabled: boolean; workWeek: WorkWeek; rules: SlaRule[] };

export async function loadSlaConfig(db: Db, workspaceId: string): Promise<SlaConfig> {
  const [ws] = await db
    .select({ features: schema.workspace.features, rules: schema.workspace.slaRules })
    .from(schema.workspace)
    .where(eq(schema.workspace.id, workspaceId));
  const features = readWorkspaceFeatures(ws?.features);
  return { enabled: features.slas, workWeek: features.slaWorkWeek, rules: readSlaRules(ws?.rules) };
}

/** Settings → SLAs as any member sees it. Guests don't get the rules. */
export async function getSlaSettings(ctx: CommandContext, workspaceId: string): Promise<SlaConfig> {
  await requireRole(ctx.db, workspaceId, ctx, ["owner", "admin", "member"]);
  return loadSlaConfig(ctx.db, workspaceId);
}

/**
 * The SLA columns the rules want on an issue as it will be after a write, or null for no change.
 * Call it inside the write's transaction with the row as it will be stored; labels are read from
 * the database, so call it after writing them.
 */
export async function slaChange(
  tx: Tx,
  issue: Pick<IssueRow, "id" | "createdAt" | "stateId" | "teamId" | "priority" | "projectId"> &
    SlaFields,
  stateType: WorkflowStateType,
  config: SlaConfig,
  now: Date,
): Promise<Partial<SlaFields> | null> {
  if (!config.enabled) return null;
  const closed = stateType === "completed" || stateType === "canceled";
  let rule: SlaRule | null = null;
  if (!closed && config.rules.length) {
    const labels = await tx
      .select({ labelId: schema.issueLabel.labelId })
      .from(schema.issueLabel)
      .where(eq(schema.issueLabel.issueId, issue.id));
    const facts = issueFilterFacts(issue as unknown as Parameters<typeof issueFilterFacts>[0], {
      stateType: () => stateType,
      labelIds: () => labels.map((l) => l.labelId),
    });
    rule = matchingSlaRule(config.rules, facts, now);
  }
  return planSla({
    current: issue,
    createdAt: issue.createdAt,
    closed,
    rule,
    workWeek: config.workWeek,
    now,
  });
}

/**
 * Store a rule-driven SLA change and sync it. A new deadline resets the notifications, and an SLA
 * clears the due date: an issue has one or the other (IS13).
 */
export async function writeSlaChange(
  tx: Tx,
  issue: Pick<IssueRow, "id" | "workspaceId" | "teamId"> & SlaFields,
  change: Partial<SlaFields>,
  now: Date,
): Promise<{ row: IssueRow; action: PendingAction }> {
  const deadlineChanged =
    change.slaBreachesAt !== undefined &&
    change.slaBreachesAt?.getTime() !== issue.slaBreachesAt?.getTime();
  const clearsDueDate = Boolean(change.slaBreachesAt);
  const [row] = await tx
    .update(schema.issue)
    .set({
      ...change,
      ...(deadlineChanged ? { slaNotified: 0 } : {}),
      ...(clearsDueDate ? { dueDate: null } : {}),
      updatedAt: now,
    })
    .where(eq(schema.issue.id, issue.id))
    .returning();
  if (!row) throw new Error("update failed");
  const synced = toSyncedIssue(row);
  return {
    row,
    action: {
      model: MODELS.issue,
      modelId: row.id,
      action: "U",
      syncGroups: [groups.team(row.teamId)],
      data: {
        slaStartedAt: synced.slaStartedAt,
        slaBreachesAt: synced.slaBreachesAt,
        ...(clearsDueDate ? { dueDate: null } : {}),
        updatedAt: synced.updatedAt,
      },
    },
  };
}

/** Run the rules over every open issue, after the rules or the switch changed. */
async function reapplyRules(tx: Tx, ctx: CommandContext, workspaceId: string, config: SlaConfig) {
  if (!config.enabled) return;
  const rows = await tx
    .select({ issue: schema.issue, stateType: schema.workflowState.type })
    .from(schema.issue)
    .innerJoin(schema.workflowState, eq(schema.workflowState.id, schema.issue.stateId))
    .where(
      and(
        eq(schema.issue.workspaceId, workspaceId),
        isNull(schema.issue.deletedAt),
        isNull(schema.issue.archivedAt),
        inArray(schema.workflowState.type, ["triage", "backlog", "unstarted", "started"]),
      ),
    )
    .for("update", { of: schema.issue });
  const now = new Date();
  const actions: PendingAction[] = [];
  for (const { issue, stateType } of rows) {
    const change = await slaChange(tx, issue, stateType, config, now);
    if (change) actions.push((await writeSlaChange(tx, issue, change, now)).action);
  }
  if (actions.length)
    await appendSyncActions(tx, workspaceId, ctx.principalId, actions, ctx.clientTxId ?? null);
}

/** The switch and the work week. Owners and admins; audited. Turning it on applies the rules. */
export async function updateSlaSettings(
  ctx: CommandContext,
  workspaceId: string,
  input: unknown,
): Promise<SlaConfig> {
  const patch = parse(updateSlaSettingsSchema, input);
  return ctx.db.transaction(async (tx) => {
    await requireRole(tx, workspaceId, ctx, ["owner", "admin"]);
    const [ws] = await tx
      .select({ features: schema.workspace.features })
      .from(schema.workspace)
      .where(eq(schema.workspace.id, workspaceId))
      .for("update");
    const before = readWorkspaceFeatures(ws?.features);
    const after = {
      ...before,
      slas: patch.enabled ?? before.slas,
      slaWorkWeek: patch.workWeek ?? before.slaWorkWeek,
    };
    // The first time SLAs go on, a workspace without rules gets the defaults to start from.
    const seed = after.slas && !before.slaDefaultsAdded;
    if (seed) {
      after.slaDefaultsAdded = true;
      const [current] = await tx
        .select({ rules: schema.workspace.slaRules })
        .from(schema.workspace)
        .where(eq(schema.workspace.id, workspaceId));
      if (readSlaRules(current?.rules).length === 0)
        await tx
          .update(schema.workspace)
          .set({ slaRules: defaultSlaRules(newId) })
          .where(eq(schema.workspace.id, workspaceId));
    }
    if (seed || after.slas !== before.slas || after.slaWorkWeek !== before.slaWorkWeek) {
      await tx
        .update(schema.workspace)
        .set({ features: after, updatedAt: new Date() })
        .where(eq(schema.workspace.id, workspaceId));
      await audit(tx, ctx, workspaceId, "sla.settings_changed", {
        from: { enabled: before.slas, workWeek: before.slaWorkWeek },
        to: { enabled: after.slas, workWeek: after.slaWorkWeek },
      });
    }
    const config = await loadSlaConfig(tx, workspaceId);
    if (after.slas && !before.slas) await reapplyRules(tx, ctx, workspaceId, config);
    return config;
  });
}

/**
 * Replace the ordered rules. Owners and admins; audited. Open issues are matched again at once,
 * so a new rule covers the issues it describes, not only the ones edited from now on.
 */
export async function saveSlaRules(
  ctx: CommandContext,
  workspaceId: string,
  input: unknown,
): Promise<SlaConfig> {
  const rules = parse(slaRulesSchema, input) as SlaRule[];
  return ctx.db.transaction(async (tx) => {
    await requireRole(tx, workspaceId, ctx, ["owner", "admin"]);
    const [ws] = await tx
      .select({ rules: schema.workspace.slaRules })
      .from(schema.workspace)
      .where(eq(schema.workspace.id, workspaceId))
      .for("update");
    const before = readSlaRules(ws?.rules);
    if (JSON.stringify(before) === JSON.stringify(rules)) return loadSlaConfig(tx, workspaceId);
    await tx
      .update(schema.workspace)
      .set({ slaRules: rules, updatedAt: new Date() })
      .where(eq(schema.workspace.id, workspaceId));
    await audit(tx, ctx, workspaceId, "sla.rules_changed", {
      from: before.length,
      to: rules.length,
    });
    const config = await loadSlaConfig(tx, workspaceId);
    await reapplyRules(tx, ctx, workspaceId, config);
    return config;
  });
}

/** The notification's source id for one warning about one deadline: retries write it once. */
function slaEventId(issueId: string, breachesAt: Date, kind: "highRisk" | "breached"): string {
  const h = createHash("sha256")
    .update(`sla:${issueId}:${breachesAt.toISOString()}:${kind}`)
    .digest("hex");
  const variant = ((Number.parseInt(h.charAt(16), 16) & 0x3) | 0x8).toString(16);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-8${h.slice(13, 16)}-${variant}${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

/**
 * Warn about SLAs that turned high risk or breached: the assignee, or the issue's subscribers
 * when nobody is assigned. Each deadline warns once per level (`sla_notified`), and the
 * notification's unique key makes overlapping runs and retries harmless. Open issues in
 * workspaces with SLAs on only. Internal: the worker calls it as the system.
 */
export async function fireSlaNotifications(
  db: Database,
  opts: { now?: Date; batch?: number; workspaceId?: string } = {},
): Promise<number> {
  const now = opts.now ?? new Date();
  const due = await db
    .select({ issue: schema.issue, features: schema.workspace.features })
    .from(schema.issue)
    .innerJoin(schema.workflowState, eq(schema.workflowState.id, schema.issue.stateId))
    .innerJoin(schema.workspace, eq(schema.workspace.id, schema.issue.workspaceId))
    .where(
      and(
        isNotNull(schema.issue.slaBreachesAt),
        sql`${schema.issue.slaNotified} < 2`,
        isNull(schema.issue.deletedAt),
        isNull(schema.issue.archivedAt),
        inArray(schema.workflowState.type, ["triage", "backlog", "unstarted", "started"]),
        or(
          lte(schema.issue.slaBreachesAt, now),
          and(
            eq(schema.issue.slaNotified, 0),
            // High risk starts at most a quarter of the window (four weeks: one week) early.
            lte(schema.issue.slaBreachesAt, new Date(now.getTime() + 8 * 86_400_000)),
          ),
        ),
        opts.workspaceId ? eq(schema.issue.workspaceId, opts.workspaceId) : undefined,
      ),
    )
    .orderBy(asc(schema.issue.slaBreachesAt))
    .limit(opts.batch ?? 500);

  let written = 0;
  for (const { issue, features } of due) {
    if (!readWorkspaceFeatures(features).slas || !issue.slaBreachesAt) continue;
    const breached = issue.slaBreachesAt <= now;
    const started = issue.slaStartedAt ?? issue.slaBreachesAt;
    if (!breached && now < slaHighRiskAt(started, issue.slaBreachesAt)) continue;
    const level = breached ? 2 : 1;
    if (issue.slaNotified >= level) continue;

    let recipients = issue.assigneeId ? [issue.assigneeId] : [];
    if (!recipients.length)
      recipients = (
        await db
          .select({ userId: schema.subscription.userId })
          .from(schema.subscription)
          .where(
            and(eq(schema.subscription.issueId, issue.id), eq(schema.subscription.active, true)),
          )
      ).map((s) => s.userId);
    const kind = breached ? "breached" : "highRisk";
    written += await createNotifications(db, {
      workspaceId: issue.workspaceId,
      sourceEventId: slaEventId(issue.id, issue.slaBreachesAt, kind),
      actorId: null,
      candidates: recipients.map((userId) => ({
        userId,
        type: breached ? "issue_sla_breached" : "issue_sla_high_risk",
        issueId: issue.id,
        data: { breachesAt: issue.slaBreachesAt?.toISOString() },
      })),
    });
    // Only if the deadline is still the one warned about: a new deadline starts over.
    await db
      .update(schema.issue)
      .set({ slaNotified: level })
      .where(
        and(
          eq(schema.issue.id, issue.id),
          eq(schema.issue.slaBreachesAt, issue.slaBreachesAt),
          sql`${schema.issue.slaNotified} < ${level}`,
        ),
      );
  }
  return written;
}
