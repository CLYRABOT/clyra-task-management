import { createHash, randomBytes } from "node:crypto";
import { schema } from "@clyra/db";
import {
  INVITATIONS_CHANNEL,
  type InvitesInput,
  invitesSchema,
  newId,
  teamAncestors,
} from "@clyra/domain";
import { and, asc, eq, gt, ilike, inArray, isNotNull, isNull, ne, or, sql } from "drizzle-orm";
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

/** Tell open clients (after commit) that these people's or this workspace's invitations changed. */
async function notifyInvitations(tx: Tx, workspaceId: string, userIds: string[]) {
  for (const to of [`ws:${workspaceId}`, ...new Set(userIds.map((id) => `user:${id}`))])
    await tx.execute(sql`select pg_notify(${INVITATIONS_CHANNEL}, ${to})`);
}

/** The accounts an invitation shows up for: the one it's bound to, else whoever has the address. */
async function recipients(tx: Tx, invitations: { userId: string | null; email: string }[]) {
  const ids = invitations.flatMap((i) => i.userId ?? []);
  const emails = invitations.filter((i) => !i.userId).map((i) => i.email.toLowerCase());
  if (!emails.length) return ids;
  const rows = await tx
    .select({ id: schema.user.id })
    .from(schema.user)
    .where(inArray(sql`lower(${schema.user.email})`, emails));
  return [...ids, ...rows.map((r) => r.id)];
}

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

    const usernames = data.invites.flatMap((i) => i.username ?? []);
    const people = usernames.length
      ? await tx
          .select({
            id: schema.user.id,
            email: schema.user.email,
            username: schema.user.username,
          })
          .from(schema.user)
          .where(inArray(schema.user.username, usernames))
      : [];
    // Whoever invites by username never learns the address, so `label` is what they gave us.
    const targets = data.invites.map((i) => {
      if (i.email) return { email: i.email, userId: null, role: i.role, label: i.email };
      const person = people.find((p) => p.username === i.username);
      if (!person)
        throw new CommandError("validation", `Nobody here is called @${i.username}`, "invites");
      return {
        email: person.email.toLowerCase(),
        userId: person.id,
        role: i.role,
        label: `@${person.username}`,
      };
    });
    const emails = [...new Set(targets.map((i) => i.email))];
    const existing = await tx
      .select({ email: schema.user.email })
      .from(schema.member)
      .innerJoin(schema.user, eq(schema.user.id, schema.member.principalId))
      .where(
        and(
          eq(schema.member.workspaceId, workspaceId),
          inArray(sql`lower(${schema.user.email})`, emails),
        ),
      );
    const skip = new Set(existing.map((e) => e.email.toLowerCase()));

    const created: { email: string; userId: string | null; label: string; token: string }[] = [];
    for (const inv of targets) {
      if (skip.has(inv.email) || created.some((c) => c.email === inv.email)) continue;
      const token = randomBytes(24).toString("base64url");
      const values = {
        role: inv.role,
        teamIds,
        tokenHash: hashToken(token),
        emailed,
        expiresAt: new Date(Date.now() + INVITE_TTL_MS),
        invitedBy: ctx.principalId,
        // Sending it again by email keeps an invitation bound to the account it was bound to.
        ...(inv.userId && { userId: inv.userId }),
      };
      await tx
        .insert(schema.invitation)
        .values({ id: newId(), workspaceId, email: inv.email, ...values })
        .onConflictDoUpdate({
          target: [schema.invitation.workspaceId, schema.invitation.email],
          targetWhere: sql`${schema.invitation.status} = 'pending'`,
          set: values,
        });
      created.push({ email: inv.email, userId: inv.userId, label: inv.label, token });
      await audit(tx, ctx, workspaceId, "member.invited", {
        ...(inv.userId ? { username: inv.label.slice(1) } : { email: inv.email }),
        role: inv.role,
      });
    }
    await notifyInvitations(tx, workspaceId, await recipients(tx, created));
    return {
      invited: created.map((c) => c.label),
      skipped: [...new Set(targets.filter((i) => skip.has(i.email)).map((i) => i.label))],
      tokens: created,
      workspaceName: ws?.name ?? "",
      inviterName: inviter?.name ?? "A teammate",
    };
  });
}

export type InvitablePerson = {
  id: string;
  name: string;
  username: string;
  image: string | null;
  status: "member" | "invited" | null;
};

const escapeLike = (s: string) => s.replace(/[\\%_]/g, (m) => `\\${m}`);

/**
 * People on this server to invite, by username or name. Only for those who may invite, and never
 * with email addresses.
 */
export async function searchInvitable(
  ctx: CommandContext,
  workspaceId: string,
  raw: string,
): Promise<InvitablePerson[]> {
  // A key is limited to one workspace, and this looks across all of them.
  if (ctx.apiKey) throw new CommandError("forbidden", "Sign in to search people");
  await requireRole(ctx.db, workspaceId, ctx, ["owner", "admin"]);
  const q = raw.trim().replace(/^@/, "").toLowerCase().slice(0, 64);
  if (q.length < 2) return [];
  const u = schema.user;
  const starts = `${escapeLike(q)}%`;
  const rows = await ctx.db
    .select({
      id: u.id,
      name: u.name,
      username: u.username,
      image: u.image,
      memberId: schema.member.id,
      invitationId: schema.invitation.id,
    })
    .from(u)
    .leftJoin(
      schema.member,
      and(eq(schema.member.principalId, u.id), eq(schema.member.workspaceId, workspaceId)),
    )
    // Only invitations by username: one sent to an address must not reveal whose address it is.
    .leftJoin(
      schema.invitation,
      and(
        eq(schema.invitation.userId, u.id),
        eq(schema.invitation.workspaceId, workspaceId),
        eq(schema.invitation.status, "pending"),
        gt(schema.invitation.expiresAt, new Date()),
      ),
    )
    .where(
      and(
        ne(u.id, ctx.principalId),
        isNotNull(u.profileCompletedAt),
        or(ilike(u.username, starts), ilike(u.name, starts), ilike(u.name, `% ${starts}`)),
      ),
    )
    .orderBy(
      sql`${u.username} = ${q} desc`,
      sql`${u.username} like ${starts} desc`,
      asc(u.username),
    )
    .limit(8);
  return rows.map(({ memberId, invitationId, ...person }) => ({
    ...person,
    status: memberId ? "member" : invitationId ? "invited" : null,
  }));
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
  inviterId: schema.user.id,
  inviterName: schema.user.name,
  inviterImage: schema.user.image,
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
  inviterId: string | null;
  inviterName: string | null;
  inviterImage: string | null;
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
    inviterId: r.inviterId,
    inviterName: r.inviterName ?? "A teammate",
    inviterImage: r.inviterImage,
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

type Recipient = Pick<typeof schema.invitation.$inferSelect, "userId" | "email" | "invitedBy">;

/** An invitation is for the account picked by username, else for whoever has the address. */
const isFor = (inv: Recipient, user: { id: string; email: string }) =>
  inv.userId ? inv.userId === user.id : inv.email.toLowerCase() === user.email.toLowerCase();

/** Joining or declining from inside the app, without the link (see acceptInvitation). */
async function mayAnswerInApp(
  db: CommandContext["db"] | Tx,
  user: { id: string; emailVerified: boolean },
  { userId, invitedBy }: Recipient,
) {
  return (
    userId === user.id ||
    user.emailVerified ||
    (invitedBy !== null && (await sharesWorkspace(db, user.id, invitedBy)))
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
    .select({
      ...previewColumns,
      invitedBy: schema.invitation.invitedBy,
      userId: schema.invitation.userId,
    })
    .from(schema.invitation)
    .innerJoin(schema.workspace, eq(schema.workspace.id, schema.invitation.workspaceId))
    .leftJoin(schema.user, eq(schema.user.id, schema.invitation.invitedBy))
    .where(
      and(
        or(
          eq(schema.invitation.userId, user.id),
          and(
            isNull(schema.invitation.userId),
            sql`lower(${schema.invitation.email}) = ${user.email.toLowerCase()}`,
          ),
        ),
        eq(schema.invitation.status, "pending"),
        gt(schema.invitation.expiresAt, new Date()),
      ),
    );
  return Promise.all(
    rows.map(async (r) => ({
      ...toPreview(r as PreviewRow),
      canJoin: await mayAnswerInApp(db, user, r),
    })),
  );
}

/**
 * Join a workspace from an invitation.
 * - `{ token }`: from the link. If it was emailed, having it proves control of the inbox, so it
 *   also marks the email as verified. A link the inviter copied proves nothing.
 * - `{ invitationId }`: from inside the app. Requires that the inviter picked this account by
 *   username, or a verified email, or an inviter who already shares a workspace with the account; otherwise anyone could sign up with someone else's
 *   address and claim their invitations.
 * The invitation must be for the signed-in user either way.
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

    const me = { ...user, id: ctx.principalId };
    if (!isFor(inv, me)) {
      throw new CommandError(
        "forbidden",
        `This invitation was sent to ${inv.email}. Sign in with that email to accept it.`,
      );
    }
    if ("invitationId" in by && !(await mayAnswerInApp(tx, me, inv))) throw needsLink();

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
    await notifyInvitations(tx, ws.id, [ctx.principalId]);
    // An invitation bound to the account may have been emailed to an address it has since left.
    const reached = inv.email.toLowerCase() === user.email.toLowerCase();
    if ("token" in by && inv.emailed && reached && !user.emailVerified) {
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
    const me = user && { ...user, id: ctx.principalId };
    if (!me || inv?.status !== "pending" || !isFor(inv, me))
      throw new CommandError("not_found", "Invitation not found");
    if (!(await mayAnswerInApp(tx, me, inv))) throw needsLink();
    await tx
      .update(schema.invitation)
      .set({ status: "revoked" })
      .where(eq(schema.invitation.id, inv.id));
    await audit(tx, ctx, inv.workspaceId, "member.invitation_declined", {
      invitationId: inv.id,
      ...(inv.userId ? {} : { email: inv.email }),
    });
    await notifyInvitations(tx, inv.workspaceId, [ctx.principalId]);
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
      userId: schema.invitation.userId,
      name: schema.user.name,
      username: schema.user.username,
      image: schema.user.image,
    })
    .from(schema.invitation)
    .leftJoin(schema.user, eq(schema.user.id, schema.invitation.userId))
    .where(
      and(eq(schema.invitation.workspaceId, workspaceId), eq(schema.invitation.status, "pending")),
    );
  return rows.map(({ userId, name, username, image, email, ...r }) => ({
    ...r,
    // Invited by username: the inviter sees the account, not its address.
    email: userId ? null : email,
    user: userId && name && username ? { id: userId, name, username, image } : null,
    expired: r.expiresAt.getTime() < Date.now(),
  }));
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
      .returning({
        id: schema.invitation.id,
        email: schema.invitation.email,
        userId: schema.invitation.userId,
      });
    if (!row) throw new CommandError("not_found", "Invitation not found");
    // Cancelling someone's pending access belongs in the trail as much as granting it.
    await audit(tx, ctx, workspaceId, "member.invitation_revoked", {
      invitationId: row.id,
      ...(row.userId ? {} : { email: row.email }),
    });
    await notifyInvitations(tx, workspaceId, await recipients(tx, [row]));
  });
}
