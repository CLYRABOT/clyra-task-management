import type { ServerMessage } from "@clyra/domain";
import type { SyncRejectedError } from "./errors.ts";

export type ConnectionStatus = "connecting" | "online" | "offline";
export type SyncStatus = {
  /** First bootstrap finished: the UI can render from local data. */
  ready: boolean;
  connection: ConnectionStatus;
  /** Local changes not yet confirmed by the server. */
  pending: number;
  isLeader: boolean;
  /** Principal ids with a live connection to this workspace, including you. */
  online: string[];
};

export type SyncEngineOptions = {
  workspaceId: string;
  /** Origin of the API, e.g. "" for same-origin or "https://clyra.example.com". */
  baseUrl?: string;
  /**
   * The signed-in user. With it, confirmed rows are kept in this browser's IndexedDB per user and
   * workspace, and a returning visit starts from them (design 04 §4.4).
   */
  userId?: string;
  /** The IndexedDB to keep them in; the browser's by default, `null` to keep nothing locally. */
  indexedDB?: IDBFactory | null;
  /** Called when the server rejects a change (it has already been rolled back locally). */
  onReject?: (error: SyncRejectedError) => void;
  /** Session expired (HTTP 401): the app should send the user to sign in. */
  onUnauthorized?: () => void;
  /** The server runs a newer sync schema: reload the app. */
  onReloadRequired?: () => void;
  /** The server dropped us from the workspace (suspended, or left): there is nothing to sync. */
  onAccessLost?: () => void;
  /** Invitations changed: yours, or the ones this workspace sent. Runs in every tab. */
  onInvitations?: (scope: "mine" | "workspace") => void;
};

/** What the leader tab relays to the other tabs over the BroadcastChannel. */
export type Relay =
  | { kind: "msg"; msg: ServerMessage }
  | { kind: "leader"; online: boolean }
  /** A new tab asks the leader for state it would otherwise only get on the next change. */
  | { kind: "hello" };
