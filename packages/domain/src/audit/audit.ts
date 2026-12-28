import { z } from "zod";

/**
 * Every kind of audit entry, with the sentence the audit log page shows for it. Enterprise
 * (`ee/`) adds saml.*, scim.* and domain.* types later.
 */
export const AUDIT_EVENT_TYPES = {
  "user.login": "Signed in",
  "user.logout": "Signed out",
  "session.revoked": "Revoked a session",
  "user.email_changed": "Changed their email address",
  "passkey.added": "Added a passkey",
  "passkey.removed": "Removed a passkey",
  "member.invited": "Invited someone to the workspace",
  "member.joined": "Joined the workspace",
  "member.invitation_revoked": "Revoked an invitation",
  "member.invitation_declined": "Declined an invitation",
  "member.role_changed": "Changed a member's role",
  "member.suspended": "Suspended a member",
  "member.unsuspended": "Unsuspended a member",
  "member.left": "Left the workspace",
  "team.member_added": "Added someone to a team",
  "team.admin_joined": "Added themselves to a private team as an admin",
  "team.member_role_changed": "Changed someone's role in a team",
  "team.member_removed": "Removed someone from a team",
  "team.visibility_changed": "Changed a team's visibility",
  "team.created": "Created a team",
  "team.updated": "Changed team settings",
  "team.deleted": "Deleted a team",
  "team.restored": "Restored a team",
  "team.retired": "Retired a team",
  "document.deleted": "Deleted a document",
  "document.restored": "Restored a document",
  "document.shared": "Shared a document with someone",
  "document.unshared": "Removed someone from a document",
  "document.link_access_changed": "Changed who can open a document by link",
  "document.published": "Published a document to the web",
  "document.unpublished": "Stopped publishing a document to the web",
  "document.sharing_changed": "Changed document sharing settings",
  "sla.settings_changed": "Changed SLA settings",
  "sla.rules_changed": "Changed SLA rules",
  "view.deleted": "Deleted a shared view",
  "view.restored": "Restored a shared view",
  "view.moved": "Changed who a view is shared with",
  "view.owner_changed": "Handed a shared view to someone else",
  "api_key.created": "Created an API key",
  "api_key.revoked": "Revoked an API key",
  "webhook.created": "Created a webhook",
  "webhook.updated": "Changed a webhook",
  "webhook.deleted": "Deleted a webhook",
  "security.settings_changed": "Changed security settings",
  "workspace.features_changed": "Turned a workspace feature on or off",
  "export.started": "Started a data export",
  "workspace.deleted": "Deleted the workspace",
  "integration.connected": "Connected an integration",
  "integration.disconnected": "Disconnected an integration",
  "app.requested": "Requested approval for an app",
  "app.approved": "Approved an app",
  "app.denied": "Denied an app",
  "app.revoked": "Revoked an app's access",
  "audit_log.access_denied": "Was refused access to the audit log",
} as const;

export type AuditEventType = keyof typeof AUDIT_EVENT_TYPES;

/** Sign-in events, hidden by the audit log's "Hide sign-in events" toggle. */
export const AUTH_AUDIT_TYPES: readonly AuditEventType[] = [
  "user.login",
  "user.logout",
  "session.revoked",
];

export const auditEventTypeSchema = z.enum(
  Object.keys(AUDIT_EVENT_TYPES) as [AuditEventType, ...AuditEventType[]],
);

export const auditQuerySchema = z.object({
  types: z.array(auditEventTypeSchema).max(50).optional(),
  hideAuth: z.boolean().optional(),
  /** Opaque cursor from the previous page: the last entry's id (UUIDv7 sorts by time). */
  cursor: z.uuid().optional(),
  limit: z.number().int().min(1).max(100).default(50),
});
export type AuditQuery = z.input<typeof auditQuerySchema>;

export type AuditEntryView = {
  id: string;
  type: AuditEventType;
  actorId: string | null;
  actorName: string | null;
  actorKind: string;
  ip: string | null;
  country: string | null;
  userAgent: string | null;
  authMethod: string | null;
  metadata: Record<string, unknown>;
  createdAt: string;
};
