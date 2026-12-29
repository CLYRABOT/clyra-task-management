import { createDb, runMigrations, schema } from "@clyra/db";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createTeam,
  deleteTeam,
  inviteMembers,
  joinTeam,
  revokeInvitation,
} from "../../../index.ts";
import { aWorld, outcome, type Person, type World } from "../../../testing/index.ts";

const url = process.env.DATABASE_URL ?? "";

/** Audit gaps and a deleted-team join found in the module 1 security review. */
describe.skipIf(!url)("Audit trail: team and invitation changes", () => {
  const { db, pool } = createDb(url || "postgres://unused");
  let world: World;
  let member: Person;

  const auditEntries = (type: string) =>
    db
      .select()
      .from(schema.auditEntry)
      .where(
        and(eq(schema.auditEntry.workspaceId, world.workspaceId), eq(schema.auditEntry.type, type)),
      );

  beforeAll(async () => {
    await runMigrations(url);
    world = await aWorld(db, "Audit trail");
    await world.aTeam();
    member = await world.aPerson("Member");
  });
  afterAll(() => pool.end());

  it("records who created a team, and how", async () => {
    const team = await createTeam(member.as, world.workspaceId, {
      name: "Design",
      key: "DES",
      private: true,
    });
    const [entry] = (await auditEntries("team.created")).filter(
      (e) => (e.metadata as { teamId?: string }).teamId === team.id,
    );
    expect(entry?.actorId).toBe(member.id);
    expect(entry?.metadata).toMatchObject({ key: "DES", private: true, parentId: null });
  });

  describe("revoking an invitation", () => {
    const email = () => `invitee.${world.tag}@example.com`;
    let invitationId = "";
    beforeAll(async () => {
      await inviteMembers(world.owner.as, world.workspaceId, {
        invites: [{ email: email(), role: "member" }],
      });
      const [inv] = await db
        .select({ id: schema.invitation.id })
        .from(schema.invitation)
        .where(
          and(
            eq(schema.invitation.workspaceId, world.workspaceId),
            eq(schema.invitation.email, email()),
          ),
        );
      invitationId = inv?.id ?? "";
    });

    it("is refused for members, and records nothing", async () => {
      const revoke = revokeInvitation(member.as, world.workspaceId, invitationId);
      expect(await outcome(revoke)).toBe("forbidden");
      expect(await auditEntries("member.invitation_revoked")).toHaveLength(0);
    });

    it("records who revoked which invitation", async () => {
      await revokeInvitation(world.owner.as, world.workspaceId, invitationId);
      const [entry] = await auditEntries("member.invitation_revoked");
      expect(entry?.actorId).toBe(world.owner.id);
      expect(entry?.metadata).toMatchObject({ invitationId, email: email() });
    });

    it("finds nothing to revoke a second time, and records nothing more", async () => {
      const again = revokeInvitation(world.owner.as, world.workspaceId, invitationId);
      expect(await outcome(again)).toBe("not_found");
      expect(await auditEntries("member.invitation_revoked")).toHaveLength(1);
    });
  });

  it("doesn't let anyone join a deleted team, even an open one", async () => {
    const ops = (await world.aTeam("Ops", "OPS")).id;
    await deleteTeam(world.owner.as, world.workspaceId, ops, { confirmKey: "OPS" });
    expect(await outcome(joinTeam(member.as, world.workspaceId, ops))).toBe("not_found");
    const rows = await db
      .select()
      .from(schema.teamMember)
      .where(and(eq(schema.teamMember.teamId, ops), eq(schema.teamMember.principalId, member.id)));
    expect(rows).toHaveLength(0);
  });
});
