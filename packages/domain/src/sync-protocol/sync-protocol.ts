/**
 * Sync wire protocol (design §5.4), shared by the browser client and the sync server.
 * Bump SYNC_SCHEMA_VERSION when synced model shapes change incompatibly: clients on an
 * older version reload the app, then bootstrap again.
 */
export const SYNC_SCHEMA_VERSION = 27;

/** How long closed (completed/canceled) issues stay in the eager bootstrap; older ones load lazily. */
export const EAGER_CLOSED_ISSUE_DAYS = 30;

export type SyncModel =
  | "team"
  | "team_member"
  | "team_resource"
  | "workflow_state"
  | "user"
  | "label"
  | "issue"
  | "issue_label"
  | "issue_relation"
  | "issue_reaction"
  | "comment"
  | "comment_reaction"
  | "project"
  | "project_milestone"
  | "project_dependency"
  | "project_label"
  | "project_update"
  | "project_update_reaction"
  | "issue_history"
  | "project_history"
  | "cycle"
  | "initiative"
  | "initiative_parent"
  | "initiative_project"
  | "initiative_update"
  | "initiative_update_reaction"
  | "favorite"
  | "favorite_folder"
  | "subscription"
  | "team_notification_setting"
  | "notification"
  | "document"
  | "document_member"
  | "document_view"
  | "document_pin"
  | "reminder"
  | "view"
  | "view_subscription"
  | "workspace"
  | "group";

/** I insert (data = full row), U update (data = changed fields), D delete, G group change. */
export type SyncActionKind = "I" | "U" | "D" | "A" | "V" | "G";

export type SyncAction = {
  syncId: number;
  model: SyncModel;
  modelId: string;
  action: SyncActionKind;
  groups: string[];
  data: Record<string, unknown> | null;
  clientTxId: string | null;
};

/** One NDJSON line of GET /sync/bootstrap. The last line is the meta line. */
export type BootstrapLine =
  | { m: SyncModel; d: Record<string, unknown> }
  | {
      meta: {
        lastSyncId: number;
        groups: string[];
        schemaVersion: number;
        principalId: string;
        /** Present on a partial bootstrap (?teams=…): only these teams' data is included. */
        teams?: string[];
      };
    };

export type MutateOp =
  | {
      op: "create";
      model:
        | "issue"
        | "label"
        | "issue_relation"
        | "issue_reaction"
        | "comment"
        | "comment_reaction"
        | "project"
        | "project_milestone"
        | "project_dependency"
        | "project_label"
        | "project_update"
        | "project_update_reaction"
        | "initiative"
        | "initiative_parent"
        | "initiative_project"
        | "initiative_update"
        | "initiative_update_reaction"
        | "favorite"
        | "favorite_folder"
        | "subscription"
        | "team_notification_setting"
        | "document"
        | "reminder"
        | "view"
        | "view_subscription"
        | "workflow_state";
      data: Record<string, unknown>;
    }
  | {
      op: "update";
      model:
        | "issue"
        | "label"
        | "workflow_state"
        | "team"
        | "comment"
        | "project"
        | "project_milestone"
        | "project_update"
        | "project_label"
        | "initiative"
        | "initiative_update"
        | "favorite"
        | "favorite_folder"
        | "subscription"
        | "team_notification_setting"
        | "notification"
        | "document"
        | "document_pin"
        | "reminder"
        | "view"
        | "cycle";
      id: string;
      data: Record<string, unknown>;
    }
  | {
      op: "delete";
      model:
        | "issue"
        | "label"
        | "issue_relation"
        | "issue_reaction"
        | "comment"
        | "comment_reaction"
        | "project"
        | "project_milestone"
        | "project_dependency"
        | "project_label"
        | "project_update"
        | "project_update_reaction"
        | "initiative"
        | "initiative_parent"
        | "initiative_project"
        | "initiative_update"
        | "initiative_update_reaction"
        | "favorite"
        | "favorite_folder"
        | "document"
        | "notification"
        | "reminder"
        | "view"
        | "view_subscription";
      id: string;
    }
  | { op: "delete"; model: "workflow_state"; id: string; data: { replacementStateId: string } }
  | { op: "resolve"; model: "comment"; id: string; data: { resolved: boolean } }
  | {
      op: "duplicate";
      model: "issue";
      data: { id: string; sourceId: string; subIssues: { id: string; sourceId: string }[] };
    }
  | { op: "cycleSettings"; model: "team"; id: string; data: Record<string, unknown> }
  | { op: "setLabels"; model: "issue"; id: string; data: { labelIds: string[] } }
  | { op: "archive"; model: "label"; id: string; data: { archived: boolean } }
  | { op: "merge"; model: "label"; id: string; data: { sourceIds: string[] } }
  | { op: "convertToGroup"; model: "label"; id: string }
  | { op: "bulk"; model: "notification"; data: { action: "readAll" | "deleteRead" | "deleteAll" } }
  | { op: "move"; model: "document"; id: string; data: Record<string, unknown> }
  | { op: "restore"; model: "document" | "view"; id: string }
  | { op: "move"; model: "view"; id: string; data: { scope: string; teamId?: string | null } }
  | { op: "owner"; model: "view"; id: string; data: { ownerId: string } }
  | { op: "duplicate"; model: "view"; id: string; data: Record<string, unknown> }
  | { op: "duplicate"; model: "document"; id: string; data: { id: string } }
  | { op: "view"; model: "document"; id: string; data: { viaLink?: boolean } }
  | { op: "pin"; model: "document"; id: string; data: { id: string } }
  | { op: "unpin"; model: "document"; id: string }
  | {
      op: "share";
      model: "document";
      id: string;
      data: { principalId: string; role: "editor" | "viewer" | null };
    }
  | { op: "linkAccess"; model: "document"; id: string; data: { linkAccess: string } }
  | {
      op: "subscriber";
      model: "document";
      id: string;
      data: { userId: string; subscribed: boolean };
    };

export type MutateTx = { clientTxId: string; ops: MutateOp[] };
export type MutateRequest = { workspaceId: string; transactions: MutateTx[] };
export type MutateResult =
  | { clientTxId: string; ok: true; syncId: number }
  | {
      clientTxId: string;
      ok: false;
      code:
        | "validation"
        | "forbidden"
        | "not_found"
        | "conflict"
        | "login_method_not_allowed"
        | "internal";
      message: string;
      field?: string | undefined;
    };

/** Server → client WebSocket messages. */
export type ServerMessage =
  | { t: "delta"; actions: SyncAction[]; lastSyncId: number }
  | { t: "groups"; added: string[]; removed: string[]; syncId: number }
  | { t: "ping" }
  /** Everyone with a live connection to this workspace right now (principal ids). */
  | { t: "presence"; users: string[] }
  /** Refetch: invitations addressed to you, or this workspace's invitations and members. */
  | { t: "invitations"; scope: "mine" | "workspace" }
  | { t: "rebootstrap"; reason: "cursor_too_old" | "too_far_behind" }
  | { t: "reload"; schemaVersion: number };

/** Client → server WebSocket messages. */
export type ClientMessage = { t: "pong" };

/** Teams a sync group string refers to (team:<id>). */
export function teamIdOfGroup(group: string): string | null {
  return group.startsWith("team:") ? group.slice(5) : null;
}

/** Postgres NOTIFY channel carrying the id of a revoked session: open sockets of it get closed. */
export const SESSION_REVOKED_CHANNEL = "session_revoked";

/** NOTIFY channel for changed invitations, carrying `user:<id>` or `ws:<id>`. */
export const INVITATIONS_CHANNEL = "invitations";

/** WebSocket close code for a socket whose session was revoked: the client reloads and signs in. */
export const SESSION_REVOKED_CLOSE = 4401;
