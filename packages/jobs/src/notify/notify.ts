import { createNotifications, type OutboxEvent } from "@clyra/commands";
import { type Database, schema } from "@clyra/db";
import { and, eq, or } from "drizzle-orm";
import { onEvent } from "../shared/definitions.ts";
import { NO_FACTS, type NotifyFacts, notificationCandidates } from "./notify-rules.ts";

const TOPICS = [
  "issue.created",
  "issue.updated",
  "comment.created",
  "comment.updated",
  "richdoc.saved",
  "project_update.created",
  "initiative_update.created",
  "document.shared",
  "document.changed",
] as const;

type Target = { issueId?: string; projectId?: string; initiativeId?: string; documentId?: string };

async function subscribers(db: Database, t: Target): Promise<string[]> {
  const where = t.issueId
    ? eq(schema.subscription.issueId, t.issueId)
    : t.projectId
      ? eq(schema.subscription.projectId, t.projectId)
      : t.initiativeId
        ? eq(schema.subscription.initiativeId, t.initiativeId)
        : t.documentId
          ? eq(schema.subscription.documentId, t.documentId)
          : null;
  if (!where) return [];
  const rows = await db
    .select({ userId: schema.subscription.userId })
    .from(schema.subscription)
    .where(and(where, eq(schema.subscription.active, true)));
  return rows.map((r) => r.userId);
}

async function teamWatchers(db: Database, teamId: string, kind: "issueAdded" | "issueDone") {
  const rows = await db
    .select({ userId: schema.teamNotificationSetting.userId })
    .from(schema.teamNotificationSetting)
    .where(
      and(
        eq(schema.teamNotificationSetting.teamId, teamId),
        eq(schema.teamNotificationSetting[kind], true),
      ),
    );
  return rows.map((r) => r.userId);
}

/** Loads only what the event's rules read; everything else stays empty. */
async function loadFacts(db: Database, event: OutboxEvent): Promise<NotifyFacts> {
  const facts: NotifyFacts = { ...NO_FACTS };
  switch (event.topic) {
    case "issue.created":
      return {
        ...facts,
        teamIssueAdded: await teamWatchers(db, event.payload.teamId, "issueAdded"),
      };
    case "issue.updated": {
      const { issueId, teamId, changes } = event.payload;
      const toState = typeof changes.stateId?.to === "string" ? changes.stateId.to : null;
      if (toState || changes.priority) facts.subscribers = await subscribers(db, { issueId });
      if (toState) {
        const [state] = await db
          .select({ type: schema.workflowState.type })
          .from(schema.workflowState)
          .where(eq(schema.workflowState.id, toState));
        if (state) facts.stateTypes = { [toState]: state.type };
        facts.teamIssueDone = await teamWatchers(db, teamId, "issueDone");
      }
      if (changes.teamId) facts.teamIssueAdded = await teamWatchers(db, teamId, "issueAdded");
      return facts;
    }
    case "comment.created": {
      const { issueId, documentId, parentId } = event.payload;
      facts.subscribers = await subscribers(
        db,
        documentId ? { documentId } : { issueId: issueId ?? undefined },
      );
      if (parentId) {
        const thread = await db
          .select({ userId: schema.comment.userId })
          .from(schema.comment)
          .where(or(eq(schema.comment.id, parentId), eq(schema.comment.parentId, parentId)));
        facts.threadParticipants = [...new Set(thread.map((c) => c.userId))];
      }
      return facts;
    }
    case "project_update.created": {
      const { projectId } = event.payload;
      facts.subscribers = await subscribers(db, { projectId });
      const [project] = await db
        .select({ leadId: schema.project.leadId })
        .from(schema.project)
        .where(eq(schema.project.id, projectId));
      const members = await db
        .select({ userId: schema.projectMember.userId })
        .from(schema.projectMember)
        .where(eq(schema.projectMember.projectId, projectId));
      facts.projectPeople = [
        ...(project?.leadId ? [project.leadId] : []),
        ...members.map((m) => m.userId),
      ];
      return facts;
    }
    case "initiative_update.created": {
      const { initiativeId } = event.payload;
      facts.subscribers = await subscribers(db, { initiativeId });
      const [initiative] = await db
        .select({ ownerId: schema.initiative.ownerId })
        .from(schema.initiative)
        .where(eq(schema.initiative.id, initiativeId));
      facts.initiativeOwner = initiative?.ownerId ?? null;
      return facts;
    }
    case "document.changed":
      return { ...facts, subscribers: await subscribers(db, event.payload) };
    default:
      return facts;
  }
}

/**
 * Turns outbox events into inbox notifications (ADR-0011). Idempotent: notifications are keyed by
 * (event, recipient), so a retry writes nothing twice.
 */
export const notifyFanoutJob = onEvent({
  name: "notify.fanout",
  on: TOPICS,
  async handle(job, { db }) {
    await fanOut(db, job.data as OutboxEvent);
  },
});

/** Write the notifications for one event; returns how many were new. */
export async function fanOut(db: Database, event: OutboxEvent): Promise<number> {
  const candidates = notificationCandidates(event, await loadFacts(db, event));
  if (candidates.length === 0) return 0;
  return createNotifications(db, {
    workspaceId: event.workspaceId,
    sourceEventId: event.id,
    actorId: event.actorId,
    candidates,
  });
}
