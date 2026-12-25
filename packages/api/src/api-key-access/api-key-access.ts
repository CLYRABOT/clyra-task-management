import type { ApiKeyGrant } from "@clyra/domain";

const READ_METHODS = new Set(["GET", "HEAD"]);

/** Routes outside a workspace that a key may use. Everything else there is account management. */
const ACCOUNT_ROUTES: { method: "read" | "write"; pattern: RegExp }[] = [
  { method: "read", pattern: /^\/api\/v1\/me$/ },
  { method: "read", pattern: /^\/api\/v1\/audit\/event-types$/ },
  { method: "read", pattern: /^\/api\/v1\/attachments\/[^/]+(\/[^/]*)?$/ },
  { method: "write", pattern: /^\/api\/v1\/uploads$/ },
];

const WORKSPACE_PATH = /^\/api\/v1\/workspaces\/([^/]+)(?:\/([^/]+))?/;

/**
 * The route-level part of a key's limits: its workspace only, reads only for `read` keys, and no
 * account management (sessions, profile, other workspaces, or keys themselves). Roles and teams
 * are enforced by the command layer from the grant.
 */
export function keyMayCall(grant: ApiKeyGrant, method: string, path: string): boolean {
  const isRead = READ_METHODS.has(method.toUpperCase());
  if (grant.scope === "read" && !isRead) return false;
  const ws = WORKSPACE_PATH.exec(path);
  if (ws) return ws[1] === grant.workspaceId && ws[2] !== "api-keys";
  return ACCOUNT_ROUTES.some((r) => r.pattern.test(path) && (r.method === "write" || isRead));
}
