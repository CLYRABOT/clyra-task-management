import { createHash, randomBytes } from "node:crypto";
import { schema } from "@clyra/db";
import { type InvitesInput, invitesSchema, newId, teamAncestors } from "@clyra/domain";
import { and, eq, gt, inArray, isNull, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { audit } from "../audit/index.ts";
import { requireRole } from "../shared/access.ts";
import type { CommandContext, Tx } from "../shared/context.ts";
import { CommandError } from "../shared/errors.ts";
import { MODELS, toSyncedUser } from "../shared/models.ts";
import { appendSyncActions, groups } from "../shared/sync.ts";
import { parse } from "../shared/validate.ts";
import { teamNodes } from "../team-hierarchy/index.ts";

const INVITE_TTL_MS = 7 * 24 * 3600 * 1000;

const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

/**
 * Create (or refresh) pending invitations. Only token hashes are stored; the plain tokens are
 * returned once so the caller can email them, or (`emailed: false`) show them to the inviter.
 */
export async function inviteMembers(
  ctx: CommandContext,
  workspaceId: string,
  input: InvitesInput,
  { emailed = true }: { emailed?: boolean } = {},
) {
  const data = parse(invitesSchema, input);
  return ctx.db.transaction(async (tx) => {
    await requireRole(tx, workspaceId, ctx, ["owner", "admin"]);
    const [ws] = await tx
      .select({ name: schema.workspace.name })
      .from(schema.workspace)
      .where(eq(schema.workspace.id, workspaceId));
    const [inviter] = await tx
      .select({ name: schema.user.name })
      .from(schema.user)
      .where(eq(schema.user.id, ctx.principalId));

    const teamIds = [...new Set(data.teamIds ?? [])];
    if (teamIds.length) {
      const found = await tx
        .select({ id: schema.team.id })
        .from(schema.team)
        .where(
          and(
            eq(schema.team.workspaceId, workspaceId),
            inArray(schema.team.id, teamIds),
            isNull(schema.team.deletedAt),
          ),
        );
      if (found.length !== teamIds.length)
        throw new CommandError("validation", "Pick teams from this workspace", "teamIds");
    }

    const emails = [...new Set(data.invites.map((i) => i.email))];
    const existing = await tx
      .select({ email: schema.user.email })
      .from(schema.member)
      .innerJoin(schema.user, eq(schema.user.id, schema.member.principalId))
      .where(and(eq(schema.member.workspaceId, workspaceId), inArray(schema.user.email, emails)));
    const skip = new Set(existing.map((e) => e.email));

    const created: { email: string; token: string }[] = [];
    for (const inv of data.invites) {
      if (skip.has(inv.email) || created.some((c) => c.email === inv.email)) continue;
      const token = randomBytes(24).toString("base64url");
      const values = {
        role: inv.role,
        teamIds,
        tokenHash: hashToken(token),
        emailed,
        expiresAt: new Date(Date.now() + INVITE_TTL_MS),
        invitedBy: ctx.principalId,
      };
      await tx
        .insert(schema.invitation)
        .values({ id: newId(), workspaceId, email: inv.email, ...values })
        .onConflictDoUpdate({
          target: [schema.invitation.workspaceId, schema.invitation.email],
          targetWhere: sql`${schema.invitation.status} = 'pending'`,
          set: values,
        });
      created.push({ email: inv.email, token });
      await audit(tx, ctx, workspaceId, "member.invited", { email: inv.email, role: inv.role });
    }
    return {
      invited: created.map((c) => c.email),
      skipped: [...skip],
      tokens: created,
      workspaceName: ws?.name ?? "",
      inviterName: inviter?.name ?? "A teammate",
    };
  });
}

export type InvitationStatus = "pending" | "accepted" | "revoked" | "expired";

const previewColumns = {
  id: schema.invitation.id,
  email: schema.invitation.email,
  role: schema.invitation.role,
  status: schema.invitation.status,
  expiresAt: schema.invitation.expiresAt,
  workspaceId: schema.workspace.id,
  workspaceName: schema.workspace.name,
  workspaceUrlKey: schema.workspace.urlKey,
  workspaceLogoUrl: schema.workspace.logoUrl,
  inviterName: schema.user.name,
};

type PreviewRow = {
  id: string;
  email: string;
  role: string;
  status: InvitationStatus;
  expiresAt: Date;
  workspaceId: string;
  workspaceName: string;
  workspaceUrlKey: string;
  workspaceLogoUrl: string | null;
  inviterName: string | null;
};

function toPreview(r: PreviewRow) {
  const status: InvitationStatus =
    r.status === "pending" && r.expiresAt.getTime() < Date.now() ? "expired" : r.status;
  return {
    id: r.id,
    email: r.email,
    role: r.role,
    status,
    workspace: {
      id: r.workspaceId,
      name: r.workspaceName,
      urlKey: r.workspaceUrlKey,
      logoUrl: r.workspaceLogoUrl,
    },
    inviterName: r.inviterName ?? "A teammate",
  };
}

export type InvitationPreview = ReturnType<typeof toPreview>;

/** Public preview for the /invite/:token page. The token itself is the credential. */
export async function getInvitationByToken(
  db: CommandContext["db"],
  token: string,
): Promise<InvitationPreview | null> {
  if (!/^[A-Za-z0-9_-]{20,64}$/.test(token)) return null;
  const [row] = await db
    .select(previewColumns)
    .from(schema.invitation)
    .innerJoin(schema.workspace, eq(schema.workspace.id, schema.invitation.workspaceId))
    .leftJoin(schema.user, eq(schema.user.id, schema.invitation.invitedBy))
    .where(eq(schema.invitation.tokenHash, hashToken(token)));
  return row ? toPreview(row as PreviewRow) : null;
}

/**
 * Whether the inviter already works with this account in some workspace. Then they know who is
 * behind the address, so the account may join without having verified it by email.
 */
async function sharesWorkspace(db: CommandContext["db"] | Tx, userId: string, inviterId: string) {
  const mine = alias(schema.member, "mine");
  const theirs = alias(schema.member, "theirs");
  const [row] = await db
    .select({ id: mine.id })
    .from(mine)
    .innerJoin(theirs, eq(theirs.workspaceId, mine.workspaceId))
    .where(
      and(
        eq(mine.principalId, userId),
        eq(mine.status, "active"),
        eq(theirs.principalId, inviterId),
        eq(theirs.status, "active"),
      ),
    )
    .limit(1);
  return Boolean(row);
}

/** Joining or declining from inside the app, without the link (see acceptInvitation). */
async function mayAnswerInApp(
  db: CommandContext["db"] | Tx,
  user: { id: string; emailVerified: boolean },
  invitedBy: string | null,
) {
  return (
    user.emailVerified || (invitedBy !== null && (await sharesWorkspace(db, user.id, invitedBy)))
  );
}

/**
 * Live invitations addressed to this user, for the inbox and onboarding. `canJoin` is false when
 * they need the link first.
 */
export async function pendingInvitationsFor(
  db: CommandContext["db"],
  user: { id: string; email: string; emailVerified: boolean },
) {
  const rows = await db
    .select({ ...previewColumns, invitedBy: schema.invitation.invitedBy })
    .from(schema.invitation)
    .innerJoin(schema.workspace, eq(schema.workspace.id, schema.invitation.workspaceId))
    .leftJoin(schema.user, eq(schema.user.id, schema.invitation.invitedBy))
    .where(
      and(
        sql`lower(${schema.invitation.email}) = ${user.email.toLowerCase()}`,
        eq(schema.invitation.status, "pending"),
        gt(schema.invitation.expiresAt, new Date()),
      ),
    );
  return Promise.all(
    rows.map(async (r) => ({
      ...toPreview(r as PreviewRow),
      canJoin: await mayAnswerInApp(db, user, r.invitedBy),
    })),
  );
}

/**
 * Join a workspace from an invitation.
 * - `{ token }`: from the link. If it was emailed, having it proves control of the inbox, so it
 *   also marks the email as verified. A link the inviter copied proves nothing.
 * - `{ invitationId }`: from inside the app. Requires a verified email, or an inviter who already
 *   shares a workspace with the account; otherwise anyone could sign up with someone else's
 *   address and claim their invitations.
 * The invitation email must match the signed-in user's email either way.
 */
export async function acceptInvitation(
  ctx: CommandContext,
  by: { token: string } | { invitationId: string },
) {
  return ctx.db.transaction(async (tx) => {
    const [user] = await tx
      .select({
        email: schema.user.email,
        emailVerified: schema.user.emailVerified,
        name: schema.user.name,
        image: schema.user.image,
        username: schema.user.username,
      })
      .from(schema.user)
      .where(eq(schema.user.id, ctx.principalId));
    if (!user) throw new CommandError("not_found", "User not found");

    const where =
      "token" in by
        ? eq(schema.invitation.tokenHash, hashToken(by.token))
        : eq(schema.invitation.id, by.invitationId);
    const [inv] = await tx.select().from(schema.invitation).where(where).for("update");
    if (!inv) throw new CommandError("not_found", "This invitation link isn't valid");

    if (inv.email.toLowerCase() !== user.email.toLowerCase()) {
      throw new CommandError(
        "forbidden",
        `This invitation was sent to ${inv.email}. Sign in with that email to accept it.`,
      );
    }
    if (
      "invitationId" in by &&
      !(await mayAnswerInApp(tx, { ...user, id: ctx.principalId }, inv.invitedBy))
    )
      throw needsLink();

    const [ws] = await tx
      .select({
        id: schema.workspace.id,
        urlKey: schema.workspace.urlKey,
        name: schema.workspace.name,
      })
      .from(schema.workspace)
      .where(eq(schema.workspace.id, inv.workspaceId));
    if (!ws) throw new CommandError("not_found", "This workspace no longer exists");

    const [already] = await tx
      .select({ id: schema.member.id })
      .from(schema.member)
      .where(
        and(eq(schema.member.workspaceId, ws.id), eq(schema.member.principalId, ctx.principalId)),
      );
    if (already) {
      if (inv.status === "pending") await markAccepted(tx, inv.id);
      return { workspace: ws, joined: false };
    }

    if (inv.status !== "pending") {
      const msg =
        inv.status === "revoked"
          ? "This invitation was revoked"
          : "This invitation was already used";
      throw new CommandError("conflict", msg);
    }
    if (inv.expiresAt.getTime() < Date.now()) {
      throw new CommandError("conflict", "This invitation has expired. Ask for a new one.");
    }

    const memberId = newId();
    await tx
      .insert(schema.member)
      .values({ id: memberId, workspaceId: ws.id, principalId: ctx.principalId, role: inv.role });
    // Members and admins join every public team; guests only see what they're added to. Teams
    // named on the invitation are joined by anyone, if they still exist in this workspace.
    const named = inv.teamIds.length ? inArray(schema.team.id, inv.teamIds) : undefined;
    const which = inv.role === "guest" ? named : or(eq(schema.team.private, false), named);
    const joinTeams = which
      ? await tx
          .select({ id: schema.team.id })
          .from(schema.team)
          .where(and(eq(schema.team.workspaceId, ws.id), which, isNull(schema.team.deletedAt)))
      : [];
    // A named sub-team brings its parents along for members (T20): they're on every team above it.
    if (inv.role !== "guest" && joinTeams.length) {
      const nodes = await teamNodes(tx, ws.id);
      for (const t of [...joinTeams])
        for (const up of teamAncestors(nodes, t.id))
          if (!joinTeams.some((j) => j.id === up)) joinTeams.push({ id: up });
    }
    const teamMembers = joinTeams.length
      ? await tx
          .insert(schema.teamMember)
          .values(
            joinTeams.map((t) => ({
              id: newId(),
              teamId: t.id,
              principalId: ctx.principalId,
              workspaceId: ws.id,
            })),
          )
          .onConflictDoNothing()
          .returning({ id: schema.teamMember.id, teamId: schema.teamMember.teamId })
      : [];
    await markAccepted(tx, inv.id);
    await audit(tx, ctx, ws.id, "member.joined", { role: inv.role, invitationId: inv.id });
    if ("token" in by && inv.emailed && !user.emailVerified) {
      await tx
        .update(schema.user)
        .set({ emailVerified: true })
        .where(eq(schema.user.id, ctx.principalId));
    }

    await appendSyncActions(tx, ws.id, ctx.principalId, [
      {
        model: MODELS.user,
        modelId: ctx.principalId,
        action: "I",
        syncGroups: [groups.workspace(ws.id)],
        data: toSyncedUser(
          { workspaceId: ws.id, principalId: ctx.principalId, role: inv.role },
          user,
        ),
      },
      ...teamMembers.map((tm) => ({
        model: MODELS.teamMember,
        modelId: tm.id,
        action: "I" as const,
        syncGroups: [groups.team(tm.teamId)],
        data: {
          id: tm.id,
          workspaceId: ws.id,
          teamId: tm.teamId,
          principalId: ctx.principalId,
          role: "member",
        },
      })),
    ]);
    return { workspace: ws, joined: true };
  });
}

const needsLink = () =>
  new CommandError(
    "forbidden",
    "Verify your email first, or open the invitation link you were sent.",
    "email_unverified",
  );

/** Turn down an invitation from inside the app. Same proof as joining there. */
export async function declineInvitation(ctx: CommandContext, invitationId: string) {
  // A key is limited to one workspace, and this may concern another.
  if (ctx.apiKey) throw new CommandError("forbidden", "Sign in to answer invitations");
  return ctx.db.transaction(async (tx) => {
    const [user] = await tx
      .select({ email: schema.user.email, emailVerified: schema.user.emailVerified })
      .from(schema.user)
      .where(eq(schema.user.id, ctx.principalId));
    const [inv] = await tx
      .select()
      .from(schema.invitation)
      .where(eq(schema.invitation.id, invitationId))
      .for("update");
    if (!user || inv?.status !== "pending" || inv.email.toLowerCase() !== user.email.toLowerCase())
      throw new CommandError("not_found", "Invitation not found");
    if (!(await mayAnswerInApp(tx, { ...user, id: ctx.principalId }, inv.invitedBy)))
      throw needsLink();
    await tx
      .update(schema.invitation)
      .set({ status: "revoked" })
      .where(eq(schema.invitation.id, inv.id));
    await audit(tx, ctx, inv.workspaceId, "member.invitation_declined", {
      invitationId: inv.id,
      email: inv.email,
    });
  });
}

async function markAccepted(tx: Tx, id: string) {
  await tx
    .update(schema.invitation)
    .set({ status: "accepted" })
    .where(eq(schema.invitation.id, id));
}

/** Pending invitations of a workspace (owners and admins). */
export async function listInvitations(ctx: CommandContext, workspaceId: string) {
  await requireRole(ctx.db, workspaceId, ctx, ["owner", "admin"]);
  const rows = await ctx.db
    .select({
      id: schema.invitation.id,
      email: schema.invitation.email,
      role: schema.invitation.role,
      expiresAt: schema.invitation.expiresAt,
      createdAt: schema.invitation.createdAt,
      teamIds: schema.invitation.teamIds,
    })
    .from(schema.invitation)
    .where(
      and(eq(schema.invitation.workspaceId, workspaceId), eq(schema.invitation.status, "pending")),
    );
  return rows.map((r) => ({ ...r, expired: r.expiresAt.getTime() < Date.now() }));
}

export async function revokeInvitation(
  ctx: CommandContext,
  workspaceId: string,
  invitationId: string,
) {
  return ctx.db.transaction(async (tx) => {
    await requireRole(tx, workspaceId, ctx, ["owner", "admin"]);
    const [row] = await tx
      .update(schema.invitation)
      .set({ status: "revoked" })
      .where(
        and(
          eq(schema.invitation.id, invitationId),
          eq(schema.invitation.workspaceId, workspaceId),
          eq(schema.invitation.status, "pending"),
        ),
      )
      .returning({ id: schema.invitation.id, email: schema.invitation.email });
    if (!row) throw new CommandError("not_found", "Invitation not found");
    // Cancelling someone's pending access belongs in the trail as much as granting it.
    await audit(tx, ctx, workspaceId, "member.invitation_revoked", {
      invitationId: row.id,
      email: row.email,
    });
  });
}
