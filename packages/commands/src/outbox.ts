import { schema } from "@clyra/db";
import { newId } from "@clyra/domain";
import { sql } from "drizzle-orm";
import type { Tx } from "./context.ts";

/**
 * Domain events: what happened, for side effects that run later in the worker (notifications,
 * webhooks, integrations). Payloads carry ids and the facts a consumer needs to decide whether
 * to act; consumers load anything else fresh, since the data may have changed since.
 */
export type DomainEvent =
  | {
      topic: "issue.created";
      payload: {
        issueId: string;
        teamId: string;
        assigneeId: string | null;
        parentId: string | null;
      };
    }
  | {
      topic: "issue.updated";
      payload: {
        issueId: string;
        teamId: string;
        /** Fields that changed, with old and new values (same shape as issue history). */
        changes: Record<string, { from: unknown; to: unknown }>;
      };
    }
  | { topic: "issue.deleted"; payload: { issueId: string; teamId: string } }
  | {
      topic: "comment.created";
      payload: {
        commentId: string;
        /** Exactly one of issueId and documentId is set (DOC17). */
        issueId: string | null;
        documentId?: string | null;
        teamId: string | null;
        parentId: string | null;
        /** Mentioned members who can see the issue, without the author. */
        mentionedUserIds: string[];
      };
    }
  | {
      /** A comment's text changed; only members newly mentioned by the edit are listed. */
      topic: "comment.updated";
      payload: {
        commentId: string;
        issueId: string | null;
        documentId?: string | null;
        teamId: string | null;
        mentionedUserIds: string[];
      };
    }
  | {
      topic: "project.created";
      payload: { projectId: string; teamIds: string[]; leadId: string | null };
    }
  | {
      topic: "project.updated";
      payload: { projectId: string; teamIds: string[]; fields: string[] };
    }
  | { topic: "project.deleted"; payload: { projectId: string; teamIds: string[] } }
  | { topic: "team.visibility_changed"; payload: { teamId: string; private: boolean } }
  | { topic: "team.issues_move_requested"; payload: { moveId: string } }
  | {
      topic: "project_update.created";
      payload: { updateId: string; projectId: string; health: string };
    }
  | {
      topic: "initiative_update.created";
      payload: { updateId: string; initiativeId: string; health: string };
    }
  | {
      /**
       * A collaborative document was persisted; its markdown copy needs refreshing. `name` says
       * which (`issue:<id>:description`, `project:<id>:description`); `issueId` is kept for
       * issue documents so events queued by older servers still work.
       */
      topic: "richdoc.saved";
      payload: {
        name: string;
        issueId?: string;
        documentId?: string;
        mentionedUserIds?: string[];
      };
    }
  /** Someone was added to a document tree (DOC13: they're told). */
  | { topic: "document.shared"; payload: { documentId: string; principalId: string } }
  /** A document page changed significantly since its subscribers were last told. */
  | { topic: "document.changed"; payload: { documentId: string } };

export type EventTopic = DomainEvent["topic"];

/** A stored event as the worker reads it back. */
export type OutboxEvent<T extends EventTopic = EventTopic> = Extract<DomainEvent, { topic: T }> & {
  id: string;
  workspaceId: string;
  actorId: string | null;
  createdAt: string;
};

/**
 * Record events in the command's transaction, so they exist exactly when the change commits. The
 * NOTIFY wakes the relay at commit; it also polls, so a missed notification only adds delay.
 */
export async function emit(
  tx: Tx,
  workspaceId: string,
  actorId: string | null,
  events: DomainEvent[],
): Promise<void> {
  if (events.length === 0) return;
  await tx.insert(schema.outbox).values(
    events.map((e) => ({
      id: newId(),
      workspaceId,
      topic: e.topic,
      actorId,
      payload: e.payload,
    })),
  );
  await tx.execute(sql`select pg_notify('outbox', '')`);
}
