import {
  addInitiativeParent,
  addInitiativeProject,
  archiveLabel,
  bulkNotifications,
  type CommandContext,
  CommandError,
  cancelReminder,
  convertLabelToGroup,
  createComment,
  createCommentReaction,
  createDocument,
  createFavorite,
  createFavoriteFolder,
  createInitiative,
  createInitiativeUpdate,
  createInitiativeUpdateReaction,
  createIssue,
  createIssueRelation,
  createLabel,
  createMilestone,
  createProject,
  createProjectDependency,
  createProjectLabel,
  createProjectUpdate,
  createProjectUpdateReaction,
  createReaction,
  createSubscription,
  createTeamNotificationSetting,
  createView,
  createWorkflowState,
  deleteComment,
  deleteCommentReaction,
  deleteDocument,
  deleteFavorite,
  deleteFavoriteFolder,
  deleteInitiative,
  deleteInitiativeUpdate,
  deleteInitiativeUpdateReaction,
  deleteIssue,
  deleteIssueRelation,
  deleteLabel,
  deleteMilestone,
  deleteNotification,
  deleteProject,
  deleteProjectDependency,
  deleteProjectLabel,
  deleteProjectUpdate,
  deleteProjectUpdateReaction,
  deleteReaction,
  deleteView,
  deleteWorkflowState,
  duplicateDocument,
  duplicateIssue,
  duplicateView,
  mergeLabels,
  moveDocument,
  moveFavorite,
  moveView,
  pinDocument,
  recordDocumentView,
  removeInitiativeParent,
  removeInitiativeProject,
  resolveCommentThread,
  restoreDocument,
  restoreView,
  setDocumentLinkAccess,
  setDocumentSubscriber,
  setIssueLabels,
  setReminder,
  setViewOwner,
  shareDocument,
  subscribeView,
  unpinDocument,
  unsubscribeView,
  updateComment,
  updateCycle,
  updateCycleSettings,
  updateDocument,
  updateDocumentPin,
  updateFavoriteFolder,
  updateInitiative,
  updateInitiativeUpdate,
  updateIssue,
  updateLabel,
  updateMilestone,
  updateNotification,
  updateProject,
  updateProjectLabel,
  updateProjectUpdate,
  updateReminder,
  updateSubscription,
  updateTeam,
  updateTeamNotificationSetting,
  updateView,
  updateWorkflowState,
  type Who,
} from "@clyra/commands";
import { type Database, schema } from "@clyra/db";
import type { MutateOp, MutateResult, MutateTx } from "@clyra/domain";
import { and, eq } from "drizzle-orm";
import { z } from "zod";

// biome-ignore lint/suspicious/noExplicitAny: each command validates its own input with Zod
type Any = any;

/** One op → one command. The command layer validates, authorizes and writes (single write path). */
async function apply(ctx: CommandContext, workspaceId: string, op: MutateOp) {
  const d = ("data" in op ? op.data : {}) as Any;
  switch (`${op.op}:${op.model}`) {
    case "create:issue":
      return createIssue(ctx, workspaceId, d);
    case "update:issue":
      return updateIssue(ctx, workspaceId, (op as { id: string }).id, d);
    case "delete:issue":
      return deleteIssue(ctx, workspaceId, (op as { id: string }).id);
    case "setLabels:issue":
      return setIssueLabels(ctx, workspaceId, (op as { id: string }).id, d);
    case "create:label":
      return createLabel(ctx, workspaceId, d);
    case "update:label":
      return updateLabel(ctx, workspaceId, (op as { id: string }).id, d);
    case "delete:label":
      return deleteLabel(ctx, workspaceId, (op as { id: string }).id);
    case "archive:label":
      return archiveLabel(ctx, workspaceId, (op as { id: string }).id, d);
    case "merge:label":
      return mergeLabels(ctx, workspaceId, (op as { id: string }).id, d);
    case "convertToGroup:label":
      return convertLabelToGroup(ctx, workspaceId, (op as { id: string }).id);
    case "create:issue_relation":
      return createIssueRelation(ctx, workspaceId, d);
    case "delete:issue_relation":
      return deleteIssueRelation(ctx, workspaceId, (op as { id: string }).id);
    case "create:issue_reaction":
      return createReaction(ctx, workspaceId, d);
    case "delete:issue_reaction":
      return deleteReaction(ctx, workspaceId, (op as { id: string }).id);
    case "create:comment":
      return createComment(ctx, workspaceId, d);
    case "duplicate:issue":
      return duplicateIssue(ctx, workspaceId, d);
    case "resolve:comment":
      return resolveCommentThread(ctx, workspaceId, (op as { id: string }).id, d);
    case "update:comment":
      return updateComment(ctx, workspaceId, (op as { id: string }).id, d);
    case "delete:comment":
      return deleteComment(ctx, workspaceId, (op as { id: string }).id);
    case "create:comment_reaction":
      return createCommentReaction(ctx, workspaceId, d);
    case "delete:comment_reaction":
      return deleteCommentReaction(ctx, workspaceId, (op as { id: string }).id);
    case "create:initiative":
      return createInitiative(ctx, workspaceId, d);
    case "update:initiative":
      return updateInitiative(ctx, workspaceId, (op as { id: string }).id, d);
    case "delete:initiative":
      return deleteInitiative(ctx, workspaceId, (op as { id: string }).id);
    case "create:initiative_parent":
      return addInitiativeParent(ctx, workspaceId, d);
    case "delete:initiative_parent":
      return removeInitiativeParent(ctx, workspaceId, (op as { id: string }).id);
    case "create:initiative_project":
      return addInitiativeProject(ctx, workspaceId, d);
    case "delete:initiative_project":
      return removeInitiativeProject(ctx, workspaceId, (op as { id: string }).id);
    case "create:initiative_update":
      return createInitiativeUpdate(ctx, workspaceId, d);
    case "update:initiative_update":
      return updateInitiativeUpdate(ctx, workspaceId, (op as { id: string }).id, d);
    case "delete:initiative_update":
      return deleteInitiativeUpdate(ctx, workspaceId, (op as { id: string }).id);
    case "create:initiative_update_reaction":
      return createInitiativeUpdateReaction(ctx, workspaceId, d);
    case "delete:initiative_update_reaction":
      return deleteInitiativeUpdateReaction(ctx, workspaceId, (op as { id: string }).id);
    case "create:favorite":
      return createFavorite(ctx, workspaceId, d);
    case "update:favorite":
      return moveFavorite(ctx, workspaceId, (op as { id: string }).id, d);
    case "delete:favorite":
      return deleteFavorite(ctx, workspaceId, (op as { id: string }).id);
    case "create:favorite_folder":
      return createFavoriteFolder(ctx, workspaceId, d);
    case "update:favorite_folder":
      return updateFavoriteFolder(ctx, workspaceId, (op as { id: string }).id, d);
    case "delete:favorite_folder":
      return deleteFavoriteFolder(ctx, workspaceId, (op as { id: string }).id);
    case "create:subscription":
      return createSubscription(ctx, workspaceId, d);
    case "update:subscription":
      return updateSubscription(ctx, workspaceId, (op as { id: string }).id, d);
    case "create:team_notification_setting":
      return createTeamNotificationSetting(ctx, workspaceId, d);
    case "update:team_notification_setting":
      return updateTeamNotificationSetting(ctx, workspaceId, (op as { id: string }).id, d);
    case "update:notification":
      return updateNotification(ctx, workspaceId, (op as { id: string }).id, d);
    case "delete:notification":
      return deleteNotification(ctx, workspaceId, (op as { id: string }).id);
    case "bulk:notification":
      return bulkNotifications(ctx, workspaceId, d);
    case "create:document":
      return createDocument(ctx, workspaceId, d);
    case "update:document":
      return updateDocument(ctx, workspaceId, (op as { id: string }).id, d);
    case "update:document_pin":
      return updateDocumentPin(ctx, workspaceId, (op as { id: string }).id, d);
    case "delete:document":
      return deleteDocument(ctx, workspaceId, (op as { id: string }).id);
    case "move:document":
      return moveDocument(ctx, workspaceId, (op as { id: string }).id, d);
    case "restore:document":
      return restoreDocument(ctx, workspaceId, (op as { id: string }).id);
    case "duplicate:document":
      return duplicateDocument(ctx, workspaceId, (op as { id: string }).id, d);
    case "view:document":
      return recordDocumentView(ctx, workspaceId, (op as { id: string }).id, d ?? {});
    case "pin:document":
      return pinDocument(ctx, workspaceId, (op as { id: string }).id, d);
    case "share:document":
      return shareDocument(ctx, workspaceId, (op as { id: string }).id, d);
    case "linkAccess:document":
      return setDocumentLinkAccess(ctx, workspaceId, (op as { id: string }).id, d);
    case "subscriber:document":
      return setDocumentSubscriber(ctx, workspaceId, (op as { id: string }).id, d);
    case "unpin:document":
      return unpinDocument(ctx, workspaceId, (op as { id: string }).id);
    case "create:view":
      return createView(ctx, workspaceId, d);
    case "update:view":
      return updateView(ctx, workspaceId, (op as { id: string }).id, d);
    case "delete:view":
      return deleteView(ctx, workspaceId, (op as { id: string }).id);
    case "restore:view":
      return restoreView(ctx, workspaceId, (op as { id: string }).id);
    case "move:view":
      return moveView(ctx, workspaceId, (op as { id: string }).id, d);
    case "owner:view":
      return setViewOwner(ctx, workspaceId, (op as { id: string }).id, d);
    case "duplicate:view":
      return duplicateView(ctx, workspaceId, (op as { id: string }).id, d);
    case "create:view_subscription":
      return subscribeView(ctx, workspaceId, String(d.viewId), d);
    case "delete:view_subscription":
      return unsubscribeView(ctx, workspaceId, { id: (op as { id: string }).id });
    case "create:reminder":
      return setReminder(ctx, workspaceId, d);
    case "update:reminder":
      return updateReminder(ctx, workspaceId, (op as { id: string }).id, d);
    case "delete:reminder":
      return cancelReminder(ctx, workspaceId, (op as { id: string }).id);
    case "create:project":
      return createProject(ctx, workspaceId, d);
    case "update:project":
      return updateProject(ctx, workspaceId, (op as { id: string }).id, d);
    case "delete:project":
      return deleteProject(ctx, workspaceId, (op as { id: string }).id);
    case "create:project_milestone":
      return createMilestone(ctx, workspaceId, d);
    case "update:project_milestone":
      return updateMilestone(ctx, workspaceId, (op as { id: string }).id, d);
    case "delete:project_milestone":
      return deleteMilestone(ctx, workspaceId, (op as { id: string }).id);
    case "create:project_dependency":
      return createProjectDependency(ctx, workspaceId, d);
    case "delete:project_dependency":
      return deleteProjectDependency(ctx, workspaceId, (op as { id: string }).id);
    case "create:project_label":
      return createProjectLabel(ctx, workspaceId, d);
    case "update:project_label":
      return updateProjectLabel(ctx, workspaceId, (op as { id: string }).id, d);
    case "delete:project_label":
      return deleteProjectLabel(ctx, workspaceId, (op as { id: string }).id);
    case "create:project_update":
      return createProjectUpdate(ctx, workspaceId, d);
    case "update:project_update":
      return updateProjectUpdate(ctx, workspaceId, (op as { id: string }).id, d);
    case "delete:project_update":
      return deleteProjectUpdate(ctx, workspaceId, (op as { id: string }).id);
    case "create:project_update_reaction":
      return createProjectUpdateReaction(ctx, workspaceId, d);
    case "delete:project_update_reaction":
      return deleteProjectUpdateReaction(ctx, workspaceId, (op as { id: string }).id);
    case "create:workflow_state":
      return createWorkflowState(ctx, workspaceId, d);
    case "update:workflow_state":
      return updateWorkflowState(ctx, workspaceId, (op as { id: string }).id, d);
    case "delete:workflow_state":
      return deleteWorkflowState(ctx, workspaceId, (op as { id: string }).id, d);
    case "update:team":
      return updateTeam(ctx, workspaceId, (op as { id: string }).id, d);
    case "cycleSettings:team":
      return updateCycleSettings(ctx, workspaceId, (op as { id: string }).id, d);
    case "update:cycle":
      return updateCycle(ctx, workspaceId, (op as { id: string }).id, d);
    default:
      throw new CommandError("validation", `Unsupported operation ${op.op} on ${op.model}`);
  }
}

const opSchema = z.object({
  op: z.enum([
    "create",
    "update",
    "delete",
    "setLabels",
    "cycleSettings",
    "resolve",
    "duplicate",
    "bulk",
    "archive",
    "merge",
    "convertToGroup",
    "move",
    "restore",
    "view",
    "pin",
    "unpin",
    "share",
    "linkAccess",
    "subscriber",
  ]),
  model: z.string().max(32),
  id: z.uuid().optional(),
  data: z.record(z.string(), z.unknown()).optional(),
});
export const mutateRequestSchema = z.object({
  workspaceId: z.uuid(),
  transactions: z
    .array(z.object({ clientTxId: z.uuid(), ops: z.array(opSchema).min(1).max(100) }))
    .min(1)
    .max(50),
});

/** Postgres deadlock / serialization failure: the whole transaction is safe to run again. */
const RETRYABLE = new Set(["40P01", "40001"]);

async function retryOnLockConflict<T>(fn: () => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await fn();
    } catch (err) {
      const code =
        (err as { code?: string; cause?: { code?: string } }).code ??
        (err as { cause?: { code?: string } }).cause?.code;
      if (!code || !RETRYABLE.has(code) || attempt >= 3) throw err;
      await new Promise((r) => setTimeout(r, 20 * 2 ** attempt + Math.random() * 20));
    }
  }
}

/**
 * Apply client transactions in order. Each runs in its own database transaction: all its ops
 * commit together or not at all. A retried transaction (same clientTxId) returns the stored
 * result instead of running twice (exactly-once, design §5.3).
 */
export async function mutate(
  db: Database,
  who: Who,
  workspaceId: string,
  transactions: MutateTx[],
): Promise<MutateResult[]> {
  const principalId = typeof who === "string" ? who : who.principalId;
  const loginMethod = typeof who === "string" ? undefined : who.loginMethod;
  const results: MutateResult[] = [];
  for (const t of transactions) {
    try {
      const result = await retryOnLockConflict(() =>
        db.transaction(async (tx) => {
          const [done] = await tx
            .select({
              result: schema.clientTransaction.result,
              principalId: schema.clientTransaction.principalId,
            })
            .from(schema.clientTransaction)
            .where(
              and(
                eq(schema.clientTransaction.workspaceId, workspaceId),
                eq(schema.clientTransaction.clientTxId, t.clientTxId),
              ),
            );
          if (done) {
            if (done.principalId !== principalId)
              throw new CommandError("conflict", "Duplicate transaction id");
            return done.result as MutateResult;
          }
          // Commands open nested transactions (savepoints) on this one.
          const ctx: CommandContext = {
            db: tx as unknown as Database,
            principalId,
            loginMethod,
            clientTxId: t.clientTxId,
          };
          for (const op of t.ops) await apply(ctx, workspaceId, op);
          const [ws] = await tx
            .select({ last: schema.workspace.lastSyncId })
            .from(schema.workspace)
            .where(eq(schema.workspace.id, workspaceId));
          const ok: MutateResult = { clientTxId: t.clientTxId, ok: true, syncId: ws?.last ?? 0 };
          await tx.insert(schema.clientTransaction).values({
            workspaceId,
            clientTxId: t.clientTxId,
            principalId,
            syncId: ok.syncId,
            result: ok,
          });
          return ok;
        }),
      );
      results.push(result);
    } catch (err) {
      if (err instanceof CommandError) {
        results.push({
          clientTxId: t.clientTxId,
          ok: false,
          code: err.code,
          message: err.message,
          field: err.field,
        });
      } else {
        console.error(err);
        results.push({
          clientTxId: t.clientTxId,
          ok: false,
          code: "internal",
          message: "Something went wrong",
        });
      }
    }
  }
  return results;
}
