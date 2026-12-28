import type { Auth } from "@clyra/auth";
import {
  acceptInvitation,
  addTeamMember,
  archiveIssue,
  CommandError,
  changeMemberRole,
  checkUrlKey,
  checkUsername,
  convertToSubTeam,
  createApiKey,
  createAttachment,
  createDocument,
  createDocumentTemplate,
  createTeam,
  createView,
  createWorkspace,
  declineInvitation,
  deleteDocument,
  deleteDocumentTemplate,
  deleteTeam,
  deleteView,
  duplicateView,
  findIssueByIdentifier,
  getDocument,
  getDocumentVersion,
  getInvitationByToken,
  getNotificationPreferences,
  getPublicDocument,
  getSecuritySettings,
  getSlaSettings,
  getTeamArchive,
  getTeamIssueMove,
  importDocuments,
  inviteMembers,
  joinTeam,
  labelUsage,
  leaveWorkspace,
  listApiKeys,
  listAuditEntries,
  listDocumentSubscribers,
  listDocuments,
  listDocumentTemplates,
  listDocumentVersions,
  listInvitations,
  listMembers,
  listPublicDocuments,
  listWorkspaceTeams,
  loadActor,
  moveDocument,
  moveView,
  pendingInvitationsFor,
  pinTeamResource,
  planSubTeamConversion,
  publishDocument,
  readableAttachment,
  removeTeamMember,
  resolveApiKey,
  resolveDocumentLink,
  restoreDocument,
  restoreDocumentVersion,
  restoreIssue,
  restoreProject,
  restoreTeam,
  restoreView,
  retireTeam,
  revokeApiKey,
  revokeInvitation,
  saveSlaRules,
  searchInvitable,
  searchWorkspace,
  setDocumentLinkAccess,
  setTeamInheritance,
  setTeamMemberRole,
  setTeamParent,
  setTeamSubAccess,
  setTeamVisibility,
  setViewOwner,
  shareDocument,
  startTeamIssueMove,
  subscribeView,
  suspendMember,
  unarchiveIssue,
  unpinTeamResource,
  unpublishDocument,
  unretireTeam,
  unsubscribeView,
  unsuspendMember,
  updateDocument,
  updateDocumentSharing,
  updateDocumentTemplate,
  updateNotificationPreferences,
  updatePreferences,
  updateProfile,
  updateSecuritySettings,
  updateSlaSettings,
  updateTeamDocumentSharing,
  updateTimeZone,
  updateUsername,
  updateView,
  updateWorkspaceFeatures,
} from "@clyra/commands";
import { type Database, schema } from "@clyra/db";
import {
  type ApiKeyGrant,
  AUDIT_EVENT_TYPES,
  type AuditQuery,
  type CreateApiKeyInput,
  type CreateDocumentInput,
  cleanFileName,
  type DocumentLinkAccess,
  INLINE_IMAGE_TYPES,
  loginMethodAllowed,
  loginMethodSchema,
  MAX_ATTACHMENT_BYTES,
  type MoveDocumentInput,
  type NotificationPreferencesPatch,
  newId,
  type PreferencesPatch,
  readPreferences,
  readWorkspaceFeatures,
  readWorkspaceSecurity,
  type ShareDocumentInput,
  type TimeZoneInput,
} from "@clyra/domain";
import { invitationEmail, type Mailer } from "@clyra/email";
import { and, count, eq, inArray, isNull } from "drizzle-orm";
import { type Context, Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import { keyMayCall } from "../api-key-access/index.ts";
import { type FileStore, MAX_IMAGE_BYTES, sniffImageType } from "../files/index.ts";
import { fixedWindowLimiter } from "../rate-limit/index.ts";
import { sessionRoutes } from "../sessions/index.ts";
import { requestInfo } from "../shared/request-info.ts";

type Vars = { userId: string; loginMethod: string | null; apiKey: ApiKeyGrant | null };

const attachmentUrl = (id: string, name: string) =>
  `/api/v1/attachments/${id}/${encodeURIComponent(name)}`;

const STATUS: Record<CommandError["code"], ContentfulStatusCode> = {
  validation: 400,
  forbidden: 403,
  not_found: 404,
  conflict: 409,
  login_method_not_allowed: 403,
};

/** Public REST API under /api/v1. Every write calls the command layer. */
export function createApi(deps: {
  db: Database;
  auth: Auth;
  files: FileStore;
  mailer: Mailer;
  /** False: invitations aren't emailed; the inviter gets the links to pass on. */
  inviteEmails: boolean;
  /** Public app URL, used for links in emails. */
  baseUrl: string;
}) {
  const { db, auth, files, mailer, inviteEmails, baseUrl } = deps;
  const api = new Hono<{ Variables: Vars }>();

  api.onError((err, c) => {
    if (err instanceof CommandError) {
      return c.json(
        { error: { code: err.code, message: err.message, field: err.field } },
        STATUS[err.code],
      );
    }
    console.error(err);
    return c.json({ error: { code: "internal", message: "Something went wrong" } }, 500);
  });

  // Public: invitation preview for the /invite/:token page (the token is the credential).
  api.get("/api/invitations/:token", async (c) => {
    const preview = await getInvitationByToken(db, c.req.param("token"));
    if (!preview)
      return c.json(
        { error: { code: "not_found", message: "This invitation link isn't valid" } },
        404,
      );
    return c.json({ invitation: preview });
  });

  // Every /api/v1 route requires a session or a personal API key (Authorization: Bearer clyra_…).
  api.use("/api/v1/*", async (c, next) => {
    const bearer = /^Bearer\s+(\S+)$/i.exec(c.req.header("authorization") ?? "")?.[1];
    if (bearer) {
      const resolved = await resolveApiKey(db, bearer);
      if (!resolved)
        return c.json(
          { error: { code: "unauthorized", message: "Invalid, expired or revoked API key" } },
          401,
        );
      if (!keyMayCall(resolved.grant, c.req.method, c.req.path))
        return c.json(
          { error: { code: "forbidden", message: "This API key can't make this request" } },
          403,
        );
      c.set("userId", resolved.principalId);
      c.set("loginMethod", null);
      c.set("apiKey", resolved.grant);
      return next();
    }
    c.set("apiKey", null);
    const session = await auth.api.getSession({ headers: c.req.raw.headers });
    if (!session)
      return c.json({ error: { code: "unauthorized", message: "Sign in required" } }, 401);
    c.set("userId", session.user.id);
    c.set("loginMethod", session.session.loginMethod ?? null);
    await next();
  });

  /** Command context for a request: who, plus where from (recorded on audit entries). */
  const cmd = (c: Context<{ Variables: Vars }>) => ({
    db,
    principalId: c.get("userId"),
    // A key request carries no sign-in method: its grant limits it instead.
    loginMethod: c.get("apiKey") ? undefined : c.get("loginMethod"),
    apiKey: c.get("apiKey"),
    request: requestInfo(c),
  });

  api.get("/api/v1/workspaces/:id/labels/usage", async (c) =>
    c.json(await labelUsage(cmd(c), c.req.param("id"))),
  );

  api.get("/api/v1/workspaces/:id/api-keys", async (c) =>
    c.json({
      keys: await listApiKeys(cmd(c), c.req.param("id"), { all: c.req.query("all") === "1" }),
    }),
  );
  api.post("/api/v1/workspaces/:id/api-keys", async (c) => {
    const body = await c.req.json().catch(() => ({}));
    return c.json(await createApiKey(cmd(c), c.req.param("id"), body as CreateApiKeyInput), 201);
  });
  api.delete("/api/v1/workspaces/:id/api-keys/:keyId", async (c) => {
    await revokeApiKey(cmd(c), c.req.param("id"), c.req.param("keyId"));
    return c.json({ ok: true });
  });

  sessionRoutes(api, { db, auth });

  api.get("/api/v1/audit/event-types", (c) =>
    c.json({
      types: Object.entries(AUDIT_EVENT_TYPES).map(([type, description]) => ({
        type,
        description,
      })),
    }),
  );

  api.get("/api/v1/workspaces/:id/search", async (c) =>
    c.json(
      await searchWorkspace(cmd(c), c.req.param("id"), {
        q: c.req.query("q") ?? "",
        includeArchived: c.req.query("include_archived") === "1",
        sort: (c.req.query("sort") as "relevance" | "updated" | "created" | undefined) ?? undefined,
        cursor: Number(c.req.query("cursor") ?? 0) || 0,
      }),
    ),
  );

  api.get("/api/v1/workspaces/:id/security", async (c) =>
    c.json({ security: await getSecuritySettings(cmd(c), c.req.param("id")) }),
  );

  api.patch("/api/v1/workspaces/:id/features", async (c) => {
    const body = await c.req.json();
    return c.json({ features: await updateWorkspaceFeatures(cmd(c), c.req.param("id"), body) });
  });

  api.patch("/api/v1/workspaces/:id/security", async (c) => {
    const body = await c.req.json().catch(() => ({}));
    return c.json({ security: await updateSecuritySettings(cmd(c), c.req.param("id"), body) });
  });

  api.get("/api/v1/workspaces/:id/audit", async (c) => {
    const types = c.req.query("types");
    const result = await listAuditEntries(cmd(c), c.req.param("id"), {
      types: types ? (types.split(",") as AuditQuery["types"]) : undefined,
      hideAuth: c.req.query("hideAuth") === "1",
      cursor: c.req.query("cursor") || undefined,
      limit: Number(c.req.query("limit") ?? 50) || 50,
    });
    return c.json(result);
  });

  api.get("/api/v1/me", async (c) => {
    const userId = c.get("userId");
    const keyWs = c.get("apiKey")?.workspaceId;
    const [user] = await db.select().from(schema.user).where(eq(schema.user.id, userId));
    if (!user) return c.json({ error: { code: "not_found", message: "User not found" } }, 404);
    const workspaces = await db
      .select({
        id: schema.workspace.id,
        name: schema.workspace.name,
        urlKey: schema.workspace.urlKey,
        logoUrl: schema.workspace.logoUrl,
        role: schema.member.role,
        security: schema.workspace.security,
        features: schema.workspace.features,
      })
      .from(schema.member)
      .innerJoin(schema.workspace, eq(schema.workspace.id, schema.member.workspaceId))
      // A suspended membership (left, or suspended by an admin) no longer opens the workspace.
      .where(
        and(
          eq(schema.member.principalId, userId),
          eq(schema.member.status, "active"),
          // An API key only ever sees its own workspace.
          keyWs ? eq(schema.member.workspaceId, keyWs) : undefined,
        ),
      );
    const teamCounts = workspaces.length
      ? await db
          .select({ workspaceId: schema.team.workspaceId, n: count() })
          .from(schema.team)
          .where(
            and(
              inArray(
                schema.team.workspaceId,
                workspaces.map((w) => w.id),
              ),
              isNull(schema.team.deletedAt),
            ),
          )
          .groupBy(schema.team.workspaceId)
      : [];
    const loginMethod = loginMethodSchema.safeParse(c.get("loginMethod")).data ?? null;
    const withTeams = workspaces.map(({ security, ...w }) => {
      const rules = readWorkspaceSecurity(security);
      // The app shows "sign in with an allowed method" instead of the workspace (W2).
      const blocked = !keyWs && !loginMethodAllowed(rules, w.role, loginMethod);
      return {
        ...w,
        features: readWorkspaceFeatures(w.features),
        teamCount: teamCounts.find((t) => t.workspaceId === w.id)?.n ?? 0,
        loginBlocked: blocked ? { allowedMethods: rules.allowedLoginMethods ?? [] } : null,
      };
    });
    const first = withTeams[0];
    const step = !user.profileCompletedAt
      ? "profile"
      : !first
        ? "workspace"
        : first.teamCount === 0
          ? "team"
          : "done";
    // Also listed once you have a workspace: the workspace menu shows a count (K3).
    const pendingInvitations = keyWs ? [] : await pendingInvitationsFor(db, user);
    return c.json({
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        username: user.username,
        emailVerified: user.emailVerified,
        image: user.image,
        productUpdates: user.productUpdates,
        preferences: readPreferences(user.preferences),
        timeZone: user.timeZone,
      },
      workspaces: withTeams,
      pendingInvitations,
      onboarding: { step, workspaceId: first?.id ?? null },
    });
  });

  api.patch("/api/v1/me/preferences", async (c) => {
    const preferences = await updatePreferences(
      cmd(c),
      (await c.req.json().catch(() => ({}))) as PreferencesPatch,
    );
    return c.json({ preferences });
  });

  api.get("/api/v1/me/notification-preferences", async (c) =>
    c.json({ preferences: await getNotificationPreferences(db, c.get("userId")) }),
  );

  api.patch("/api/v1/me/notification-preferences", async (c) => {
    const preferences = await updateNotificationPreferences(
      cmd(c),
      (await c.req.json().catch(() => ({}))) as NotificationPreferencesPatch,
    );
    return c.json({ preferences });
  });

  api.put("/api/v1/me/time-zone", async (c) => {
    const result = await updateTimeZone(
      cmd(c),
      (await c.req.json().catch(() => ({}))) as TimeZoneInput,
    );
    return c.json(result);
  });

  api.patch("/api/v1/me/profile", async (c) => {
    const user = await updateProfile(cmd(c), await c.req.json());
    return c.json({ user });
  });

  api.get("/api/v1/me/username-available", async (c) =>
    c.json(await checkUsername(cmd(c), c.req.query("username") ?? "")),
  );

  api.patch("/api/v1/me/username", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { username: unknown };
    return c.json(await updateUsername(cmd(c), body));
  });

  api.get("/api/v1/workspaces/check-url", async (c) => {
    return c.json(await checkUrlKey(db, c.req.query("key") ?? ""));
  });

  api.post("/api/v1/workspaces", async (c) => {
    const workspace = await createWorkspace(cmd(c), await c.req.json());
    return c.json({ workspace }, 201);
  });

  api.post("/api/v1/workspaces/:id/teams", async (c) => {
    const team = await createTeam(cmd(c), c.req.param("id"), await c.req.json());
    return c.json({ team }, 201);
  });

  api.get("/api/v1/workspaces/:id/teams", async (c) => {
    const workspaceId = c.req.param("id");
    // Only teams this person may see: guests and private teams need a team membership.
    const actor = await loadActor(db, workspaceId, cmd(c));
    const teams =
      actor.teamIds.size === 0
        ? []
        : await db
            .select()
            .from(schema.team)
            .where(
              and(
                eq(schema.team.workspaceId, workspaceId),
                inArray(schema.team.id, [...actor.teamIds]),
              ),
            );
    return c.json({ teams });
  });

  api.post("/api/v1/workspaces/:id/teams/:teamId/members", async (c) => {
    await addTeamMember(cmd(c), c.req.param("id"), c.req.param("teamId"), await c.req.json());
    return c.body(null, 204);
  });

  api.get("/api/v1/workspaces/:id/admin/teams", async (c) => {
    return c.json({ teams: await listWorkspaceTeams(cmd(c), c.req.param("id")) });
  });

  api.put("/api/v1/workspaces/:id/teams/:teamId/visibility", async (c) => {
    const team = await setTeamVisibility(
      cmd(c),
      c.req.param("id"),
      c.req.param("teamId"),
      await c.req.json(),
    );
    return c.json({ team });
  });

  // Old identifiers (a moved issue, a renamed team) resolve to the issue as it is now.
  api.get("/api/v1/workspaces/:id/resolve-issue/:identifier", async (c) => {
    const issue = await findIssueByIdentifier(cmd(c), c.req.param("id"), c.req.param("identifier"));
    return c.json({ issue });
  });

  api.post("/api/v1/workspaces/:id/teams/:teamId/move-issues", async (c) => {
    const move = await startTeamIssueMove(
      cmd(c),
      c.req.param("id"),
      c.req.param("teamId"),
      await c.req.json(),
    );
    return c.json({ move }, 202);
  });

  api.get("/api/v1/workspaces/:id/issue-moves/:moveId", async (c) => {
    return c.json({
      move: await getTeamIssueMove(cmd(c), c.req.param("id"), c.req.param("moveId")),
    });
  });

  api.get("/api/v1/workspaces/:id/teams/:teamId/archive", async (c) => {
    return c.json(await getTeamArchive(cmd(c), c.req.param("id"), c.req.param("teamId")));
  });

  api.post("/api/v1/workspaces/:id/issues/:issueId/archive", async (c) => {
    await archiveIssue(cmd(c), c.req.param("id"), c.req.param("issueId"));
    return c.body(null, 204);
  });

  api.post("/api/v1/workspaces/:id/issues/:issueId/unarchive", async (c) => {
    return c.json({
      issue: await unarchiveIssue(cmd(c), c.req.param("id"), c.req.param("issueId")),
    });
  });

  api.post("/api/v1/workspaces/:id/issues/:issueId/restore", async (c) => {
    return c.json({ issue: await restoreIssue(cmd(c), c.req.param("id"), c.req.param("issueId")) });
  });

  // Documents (DOC6): the same commands the sync mutations use, so API keys get the same rules.
  const docBody = async (c: Context<{ Variables: Vars }>) =>
    (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  // Document templates (DOC16): not synced, so the pickers and settings read them here.
  api.get("/api/v1/workspaces/:id/document-templates", async (c) =>
    c.json({ templates: await listDocumentTemplates(cmd(c), c.req.param("id")) }),
  );
  api.post("/api/v1/workspaces/:id/document-templates", async (c) =>
    c.json(
      {
        template: await createDocumentTemplate(
          cmd(c),
          c.req.param("id"),
          (await docBody(c)) as Parameters<typeof createDocumentTemplate>[2],
        ),
      },
      201,
    ),
  );
  api.patch("/api/v1/workspaces/:id/document-templates/:tid", async (c) =>
    c.json({
      template: await updateDocumentTemplate(
        cmd(c),
        c.req.param("id"),
        c.req.param("tid"),
        await docBody(c),
      ),
    }),
  );
  api.delete("/api/v1/workspaces/:id/document-templates/:tid", async (c) => {
    await deleteDocumentTemplate(cmd(c), c.req.param("id"), c.req.param("tid"));
    return c.body(null, 204);
  });
  // Public pages (DOC21): no session. Rate-limited per IP and kept out of search engines; only
  // live public trees answer, everything else is the same 404.
  const publicLimit = fixedWindowLimiter({ limit: 120, windowMs: 60_000 });
  api.get("/api/public/:workspace/documents/:slugId", async (c) => {
    c.header("X-Robots-Tag", "noindex, nofollow");
    const { ok, retryAfterS } = publicLimit(requestInfo(c).ip ?? "unknown");
    if (!ok) {
      c.header("Retry-After", String(retryAfterS));
      return c.json({ error: { code: "rate_limited", message: "Too many requests" } }, 429);
    }
    c.header("Cache-Control", "no-store");
    return c.json({
      document: await getPublicDocument(db, c.req.param("workspace"), c.req.param("slugId")),
    });
  });
  // Markdown import (DOC22): the client unpacks files and uploads images; this creates the pages.
  api.post(
    "/api/v1/workspaces/:id/documents/import",
    bodyLimit({
      maxSize: 60 * 1024 * 1024,
      onError: (c) =>
        c.json({ error: { code: "validation", message: "This import is too large" } }, 413),
    }),
    async (c) =>
      c.json(
        await importDocuments(
          cmd(c),
          c.req.param("id"),
          (await docBody(c)) as Parameters<typeof importDocuments>[2],
        ),
        201,
      ),
  );
  // A team's document link policy (DOC12): team owners and admins.
  api.patch("/api/v1/workspaces/:id/teams/:teamId/document-sharing", async (c) =>
    c.json({
      team: await updateTeamDocumentSharing(
        cmd(c),
        c.req.param("id"),
        c.req.param("teamId"),
        await docBody(c),
      ),
    }),
  );
  // Document sharing (DOC20): the publish policy (read by everyone through /me), the public links
  // list for admins, and publishing a tree to the web or stopping it.
  api.patch("/api/v1/workspaces/:id/document-sharing", async (c) =>
    c.json({
      features: await updateDocumentSharing(cmd(c), c.req.param("id"), await docBody(c)),
    }),
  );
  // SLAs: the switch and work week (also read through /me), and the ordered rules.
  api.get("/api/v1/workspaces/:id/slas", async (c) =>
    c.json(await getSlaSettings(cmd(c), c.req.param("id"))),
  );
  api.patch("/api/v1/workspaces/:id/slas", async (c) =>
    c.json(await updateSlaSettings(cmd(c), c.req.param("id"), await docBody(c))),
  );
  api.put("/api/v1/workspaces/:id/slas/rules", async (c) =>
    c.json(await saveSlaRules(cmd(c), c.req.param("id"), await docBody(c))),
  );
  api.get("/api/v1/workspaces/:id/public-documents", async (c) =>
    c.json({ documents: await listPublicDocuments(cmd(c), c.req.param("id")) }),
  );
  api.post("/api/v1/workspaces/:id/documents/:docId/publish", async (c) =>
    c.json(await publishDocument(cmd(c), c.req.param("id"), c.req.param("docId"))),
  );
  api.delete("/api/v1/workspaces/:id/documents/:docId/publish", async (c) =>
    c.json(await unpublishDocument(cmd(c), c.req.param("id"), c.req.param("docId"))),
  );
  // Version history (DOC18): read-only list and bodies, and a restore that returns the old body
  // for the client to apply through the live editor, so collaborators see it as a normal edit.
  api.get("/api/v1/workspaces/:id/documents/:docId/versions", async (c) =>
    c.json({
      versions: await listDocumentVersions(cmd(c), c.req.param("id"), c.req.param("docId")),
    }),
  );
  api.get("/api/v1/workspaces/:id/documents/:docId/versions/:vid", async (c) =>
    c.json({
      version: await getDocumentVersion(
        cmd(c),
        c.req.param("id"),
        c.req.param("docId"),
        c.req.param("vid"),
      ),
    }),
  );
  api.post("/api/v1/workspaces/:id/documents/:docId/versions/:vid/restore", async (c) =>
    c.json(
      await restoreDocumentVersion(
        cmd(c),
        c.req.param("id"),
        c.req.param("docId"),
        c.req.param("vid"),
      ),
    ),
  );
  api.get("/api/v1/workspaces/:id/documents", async (c) =>
    c.json({
      documents: await listDocuments(cmd(c), c.req.param("id"), {
        deleted: c.req.query("deleted") === "1",
      }),
    }),
  );
  api.get("/api/v1/workspaces/:id/documents/resolve/:slugId", async (c) =>
    c.json(await resolveDocumentLink(cmd(c), c.req.param("id"), c.req.param("slugId"))),
  );
  api.get("/api/v1/workspaces/:id/documents/:docId", async (c) =>
    c.json(await getDocument(cmd(c), c.req.param("id"), c.req.param("docId"))),
  );
  api.post("/api/v1/workspaces/:id/documents", async (c) => {
    const body = await docBody(c);
    const input = { id: newId(), ...body } as CreateDocumentInput;
    return c.json({ document: await createDocument(cmd(c), c.req.param("id"), input) }, 201);
  });
  api.patch("/api/v1/workspaces/:id/documents/:docId", async (c) => {
    const ws = c.req.param("id");
    return c.json({
      document: await updateDocument(cmd(c), ws, c.req.param("docId"), await docBody(c)),
    });
  });
  api.post("/api/v1/workspaces/:id/documents/:docId/move", async (c) => {
    const ws = c.req.param("id");
    const body = (await docBody(c)) as MoveDocumentInput;
    return c.json({ document: await moveDocument(cmd(c), ws, c.req.param("docId"), body) });
  });
  api.delete("/api/v1/workspaces/:id/documents/:docId", async (c) => {
    await deleteDocument(cmd(c), c.req.param("id"), c.req.param("docId"));
    return c.body(null, 204);
  });
  api.get("/api/v1/workspaces/:id/documents/:docId/subscribers", async (c) =>
    c.json({
      userIds: await listDocumentSubscribers(cmd(c), c.req.param("id"), c.req.param("docId")),
    }),
  );
  api.post("/api/v1/workspaces/:id/documents/:docId/members", async (c) => {
    const body = (await docBody(c)) as ShareDocumentInput;
    const member = await shareDocument(cmd(c), c.req.param("id"), c.req.param("docId"), body);
    return c.json({ member });
  });
  api.post("/api/v1/workspaces/:id/documents/:docId/link-access", async (c) => {
    const body = (await docBody(c)) as { linkAccess: DocumentLinkAccess };
    return c.json(
      await setDocumentLinkAccess(cmd(c), c.req.param("id"), c.req.param("docId"), body),
    );
  });
  api.post("/api/v1/workspaces/:id/documents/:docId/restore", async (c) => {
    return c.json({
      document: await restoreDocument(cmd(c), c.req.param("id"), c.req.param("docId")),
    });
  });

  // Saved views (V3). The web app writes through sync; these are for API clients.
  api.post("/api/v1/workspaces/:id/views", async (c) =>
    c.json({ view: await createView(cmd(c), c.req.param("id"), await c.req.json()) }),
  );
  api.patch("/api/v1/workspaces/:id/views/:viewId", async (c) =>
    c.json({
      view: await updateView(cmd(c), c.req.param("id"), c.req.param("viewId"), await c.req.json()),
    }),
  );
  api.delete("/api/v1/workspaces/:id/views/:viewId", async (c) => {
    await deleteView(cmd(c), c.req.param("id"), c.req.param("viewId"));
    return c.body(null, 204);
  });
  api.post("/api/v1/workspaces/:id/views/:viewId/restore", async (c) =>
    c.json({ view: await restoreView(cmd(c), c.req.param("id"), c.req.param("viewId")) }),
  );
  api.post("/api/v1/workspaces/:id/views/:viewId/move", async (c) =>
    c.json({
      view: await moveView(cmd(c), c.req.param("id"), c.req.param("viewId"), await c.req.json()),
    }),
  );
  api.post("/api/v1/workspaces/:id/views/:viewId/owner", async (c) =>
    c.json({
      view: await setViewOwner(
        cmd(c),
        c.req.param("id"),
        c.req.param("viewId"),
        await c.req.json(),
      ),
    }),
  );
  api.post("/api/v1/workspaces/:id/views/:viewId/duplicate", async (c) =>
    c.json({
      view: await duplicateView(
        cmd(c),
        c.req.param("id"),
        c.req.param("viewId"),
        await c.req.json(),
      ),
    }),
  );
  api.put("/api/v1/workspaces/:id/views/:viewId/subscription", async (c) =>
    c.json({
      subscription: await subscribeView(
        cmd(c),
        c.req.param("id"),
        c.req.param("viewId"),
        await c.req.json(),
      ),
    }),
  );
  api.delete("/api/v1/workspaces/:id/views/:viewId/subscription", async (c) => {
    await unsubscribeView(cmd(c), c.req.param("id"), { viewId: c.req.param("viewId") });
    return c.body(null, 204);
  });

  api.post("/api/v1/workspaces/:id/projects/:projectId/restore", async (c) => {
    return c.json({
      project: await restoreProject(cmd(c), c.req.param("id"), c.req.param("projectId")),
    });
  });

  api.post("/api/v1/workspaces/:id/teams/:teamId/parent", async (c) => {
    const team = await setTeamParent(
      cmd(c),
      c.req.param("id"),
      c.req.param("teamId"),
      await c.req.json(),
    );
    return c.json({ team });
  });

  api.post("/api/v1/workspaces/:id/teams/:teamId/sub-access", async (c) => {
    const team = await setTeamSubAccess(
      cmd(c),
      c.req.param("id"),
      c.req.param("teamId"),
      await c.req.json(),
    );
    return c.json({ team });
  });

  api.post("/api/v1/workspaces/:id/teams/:teamId/inheritance", async (c) => {
    const team = await setTeamInheritance(
      cmd(c),
      c.req.param("id"),
      c.req.param("teamId"),
      await c.req.json(),
    );
    return c.json({ team });
  });

  api.get("/api/v1/workspaces/:id/teams/:teamId/convert-plan", async (c) => {
    const parentId = c.req.query("parentId") ?? "";
    return c.json(
      await planSubTeamConversion(cmd(c), c.req.param("id"), c.req.param("teamId"), parentId),
    );
  });

  api.post("/api/v1/workspaces/:id/teams/:teamId/convert", async (c) => {
    return c.json(
      await convertToSubTeam(cmd(c), c.req.param("id"), c.req.param("teamId"), await c.req.json()),
    );
  });

  api.post("/api/v1/workspaces/:id/teams/:teamId/retire", async (c) => {
    const team = await retireTeam(
      cmd(c),
      c.req.param("id"),
      c.req.param("teamId"),
      await c.req.json(),
    );
    return c.json({ team });
  });

  api.post("/api/v1/workspaces/:id/teams/:teamId/unretire", async (c) => {
    const team = await unretireTeam(cmd(c), c.req.param("id"), c.req.param("teamId"));
    return c.json({ team });
  });

  api.post("/api/v1/workspaces/:id/teams/:teamId/delete", async (c) => {
    await deleteTeam(cmd(c), c.req.param("id"), c.req.param("teamId"), await c.req.json());
    return c.body(null, 204);
  });

  api.post("/api/v1/workspaces/:id/teams/:teamId/restore", async (c) => {
    const team = await restoreTeam(cmd(c), c.req.param("id"), c.req.param("teamId"));
    return c.json({ team });
  });

  api.post("/api/v1/workspaces/:id/teams/:teamId/resources", async (c) => {
    const resource = await pinTeamResource(
      cmd(c),
      c.req.param("id"),
      c.req.param("teamId"),
      await c.req.json(),
    );
    return c.json({ resource }, 201);
  });

  api.delete("/api/v1/workspaces/:id/teams/:teamId/resources/:resourceId", async (c) => {
    await unpinTeamResource(
      cmd(c),
      c.req.param("id"),
      c.req.param("teamId"),
      c.req.param("resourceId"),
    );
    return c.body(null, 204);
  });

  api.post("/api/v1/workspaces/:id/teams/:teamId/join", async (c) => {
    await joinTeam(cmd(c), c.req.param("id"), c.req.param("teamId"));
    return c.body(null, 204);
  });

  api.patch("/api/v1/workspaces/:id/teams/:teamId/members/:principalId", async (c) => {
    const body = (await c.req.json()) as { role: "owner" | "member" };
    await setTeamMemberRole(cmd(c), c.req.param("id"), c.req.param("teamId"), {
      principalId: c.req.param("principalId"),
      role: body.role,
    });
    return c.body(null, 204);
  });

  api.delete("/api/v1/workspaces/:id/teams/:teamId/members/:principalId", async (c) => {
    await removeTeamMember(cmd(c), c.req.param("id"), c.req.param("teamId"), {
      principalId: c.req.param("principalId"),
    });
    return c.body(null, 204);
  });

  api.get("/api/v1/workspaces/:id/members", async (c) => {
    const members = await listMembers(cmd(c), c.req.param("id"));
    return c.json({ members });
  });

  api.patch("/api/v1/workspaces/:id/members/:principalId", async (c) => {
    const ctx = cmd(c);
    const id = c.req.param("id");
    const target = c.req.param("principalId");
    const body = (await c.req.json().catch(() => ({}))) as { role?: unknown; status?: unknown };
    if (body.role !== undefined) await changeMemberRole(ctx, id, target, { role: body.role });
    if (body.status === "suspended") await suspendMember(ctx, id, target);
    else if (body.status === "active") await unsuspendMember(ctx, id, target);
    else if (body.status !== undefined)
      throw new CommandError("validation", "Status must be active or suspended", "status");
    return c.body(null, 204);
  });

  api.post("/api/v1/workspaces/:id/leave", async (c) => {
    await leaveWorkspace(cmd(c), c.req.param("id"));
    return c.body(null, 204);
  });

  api.post("/api/v1/workspaces/:id/invitations", async (c) => {
    const result = await inviteMembers(cmd(c), c.req.param("id"), await c.req.json(), {
      emailed: inviteEmails,
    });
    const { invited, skipped } = result;
    const linkTo = (token: string) => new URL(`/invite/${token}`, baseUrl).toString();
    if (!inviteEmails) {
      // Someone picked by username answers in their inbox; they need no link.
      const links = result.tokens
        .filter((t) => !t.userId)
        .map((t) => ({ email: t.email, url: linkTo(t.token) }));
      return c.json({ invited, skipped, links }, 201);
    }
    // After commit. Delivery failures are logged, not surfaced: the invite exists and can be
    // re-sent. (Moves to the job queue with M2.)
    for (const { email, token } of result.tokens) {
      mailer
        .send(
          invitationEmail({
            to: email,
            url: linkTo(token),
            inviterName: result.inviterName,
            workspaceName: result.workspaceName,
          }),
        )
        .catch((err) => console.error("invitation email failed", err));
    }
    return c.json({ invited, skipped, links: [] }, 201);
  });

  api.get("/api/v1/workspaces/:id/invitations", async (c) => {
    const invitations = await listInvitations(cmd(c), c.req.param("id"));
    return c.json({ invitations });
  });

  api.get("/api/v1/workspaces/:id/invitable", async (c) => {
    const people = await searchInvitable(cmd(c), c.req.param("id"), c.req.query("q") ?? "");
    return c.json({ people });
  });

  api.delete("/api/v1/workspaces/:id/invitations/:invitationId", async (c) => {
    await revokeInvitation(cmd(c), c.req.param("id"), c.req.param("invitationId"));
    return c.body(null, 204);
  });

  api.post("/api/v1/invitations/accept", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      token?: unknown;
      invitationId?: unknown;
    };
    const by =
      typeof body.token === "string"
        ? { token: body.token }
        : typeof body.invitationId === "string"
          ? { invitationId: body.invitationId }
          : null;
    if (!by) throw new CommandError("validation", "Provide token or invitationId");
    const result = await acceptInvitation(cmd(c), by);
    return c.json(result);
  });

  api.post("/api/v1/invitations/:invitationId/decline", async (c) => {
    await declineInvitation(cmd(c), c.req.param("invitationId"));
    return c.body(null, 204);
  });

  api.post("/api/v1/uploads", async (c) => {
    const body = await c.req.parseBody();
    const file = body.file;
    if (!(file instanceof File))
      return c.json({ error: { code: "validation", message: "No file" } }, 400);
    if (file.size > MAX_IMAGE_BYTES)
      return c.json({ error: { code: "validation", message: "Max file size is 10 MB" } }, 400);
    const bytes = new Uint8Array(await file.arrayBuffer());
    const type = sniffImageType(bytes);
    if (!type)
      return c.json(
        { error: { code: "validation", message: "Use a PNG, JPEG, WebP or GIF image" } },
        400,
      );
    const name = await files.put(bytes, type);
    return c.json({ url: `/uploads/${name}` }, 201);
  });

  api.post(
    "/api/v1/attachments",
    // Refuse oversized uploads while they stream in, before they're buffered in memory.
    bodyLimit({
      maxSize: MAX_ATTACHMENT_BYTES + 64 * 1024,
      onError: (c) =>
        c.json({ error: { code: "validation", message: "Max file size is 25 MB" } }, 413),
    }),
    async (c) => {
      const body = await c.req.parseBody();
      const file = body.file;
      const issueId = typeof body.issueId === "string" ? body.issueId : "";
      if (!(file instanceof File))
        return c.json({ error: { code: "validation", message: "No file" } }, 400);
      if (file.size > MAX_ATTACHMENT_BYTES)
        return c.json({ error: { code: "validation", message: "Max file size is 25 MB" } }, 400);
      const bytes = new Uint8Array(await file.arrayBuffer());
      const image = sniffImageType(bytes);
      const id = newId();
      // A declared image type that the bytes don't back up must not be served inline later.
      const declared = (file.type || "application/octet-stream").slice(0, 200);
      const contentType =
        image ??
        ((INLINE_IMAGE_TYPES as readonly string[]).includes(declared)
          ? "application/octet-stream"
          : declared);
      let stored = false;
      const row = await createAttachment(
        cmd(c),
        { id, issueId, name: cleanFileName(file.name), contentType, size: bytes.byteLength },
        async (fileId) => {
          await files.putPrivate(fileId, bytes);
          stored = true;
        },
      ).catch(async (e) => {
        if (stored) await files.removePrivate(id);
        throw e;
      });
      return c.json(
        {
          attachment: {
            id: row.id,
            name: row.name,
            size: row.size,
            contentType: row.contentType,
            isImage: Boolean(image),
            url: attachmentUrl(row.id, row.name),
          },
        },
        201,
      );
    },
  );

  api.get("/api/v1/attachments/:id/:name?", async (c) => {
    const row = await readableAttachment(db, cmd(c), c.req.param("id"));
    const bytes = row && (await files.getPrivate(row.id));
    if (!row || !bytes)
      return c.json({ error: { code: "not_found", message: "File not found" } }, 404);
    // Only verified images render inline. Everything else downloads, in a sandbox, so an
    // uploaded HTML or SVG file can never run script on this origin.
    const inline = (INLINE_IMAGE_TYPES as readonly string[]).includes(row.contentType);
    return c.body(bytes as Uint8Array<ArrayBuffer>, 200, {
      "content-type": inline ? row.contentType : "application/octet-stream",
      "content-disposition": `${inline ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(row.name)}`,
      "content-security-policy": "default-src 'none'; sandbox",
      "x-content-type-options": "nosniff",
      "cache-control": "private, max-age=31536000, immutable",
    });
  });

  api.get("/uploads/:name", async (c) => {
    const file = await files.get(c.req.param("name"));
    if (!file) return c.notFound();
    return c.body(file.bytes as Uint8Array<ArrayBuffer>, 200, {
      "content-type": file.contentType,
      "cache-control": "public, max-age=31536000, immutable",
      "x-content-type-options": "nosniff",
    });
  });

  return api;
}
