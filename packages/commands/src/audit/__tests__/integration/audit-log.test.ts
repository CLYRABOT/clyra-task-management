import { createDb, runMigrations, schema } from "@clyra/db";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  acceptInvitation,
  changeMemberRole,
  inviteMembers,
  listAuditEntries,
  pruneAuditEntries,
  recordAuthEvent,
  suspendMember,
} from "../../../index.ts";
import { aWorld, outcome, type Person, type World } from "../../../testing/index.ts";

const url = process.env.DATABASE_URL ?? "";
const DAY = 86_400_000;

describe.skipIf(!url)("Audit log", () => {
  const { db, pool } = createDb(url || "postgres://unused");
  const request = { ip: "203.0.113.7", userAgent: "Vitest" };
  let world: World;
  let member: Person;

  /** `who` acting from a browser at a known address. */
  const from = (who: Person) => ({ ...who.as, request });
  const entriesFor = (filter: Parameters<typeof listAuditEntries>[2] = {}) =>
    listAuditEntries(from(world.owner), world.workspaceId, filter);
  const entriesBy = async (who: Person) =>
    (
      await db
        .select({ n: sql<number>`count(*)::int` })
        .from(schema.auditEntry)
        .where(eq(schema.auditEntry.actorId, who.id))
    )[0]?.n ?? 0;

  beforeAll(async () => {
    await runMigrations(url);
    world = await aWorld(db, "Audit");
    // Member joins through an invitation, as people really do
    member = await world.anOutsider("Member");
    const res = await inviteMembers(from(world.owner), world.workspaceId, {
      invites: [{ email: member.email, role: "member" }],
    });
    await acceptInvitation(from(member), { token: res.tokens[0]?.token ?? "" });
  });
  afterAll(() => pool.end());

  describe("member changes", () => {
    it("records the invitation and the join", async () => {
      const types = (await entriesFor()).entries.map((e) => e.type);
      expect(types).toContain("member.invited");
      expect(types).toContain("member.joined");
    });

    it("records a role change with who made it and from where", async () => {
      await changeMemberRole(from(world.owner), world.workspaceId, member.id, { role: "admin" });
      await changeMemberRole(from(world.owner), world.workspaceId, member.id, { role: "member" });
      const role = (await entriesFor()).entries.find((e) => e.type === "member.role_changed");
      expect(role?.metadata).toMatchObject({ from: "admin", to: "member" });
      expect(role).toMatchObject({
        actorId: world.owner.id,
        ip: "203.0.113.7",
        userAgent: "Vitest",
      });
    });
  });

  describe("sign-ins", () => {
    beforeAll(async () => {
      await recordAuthEvent(db, {
        userId: member.id,
        type: "user.login",
        request: { ...request, authMethod: "password" },
      });
    });

    it("records a sign-in in the member's workspace, with the method used", async () => {
      const { entries } = await entriesFor({ types: ["user.login"] });
      expect(entries[0]).toMatchObject({ actorId: member.id, authMethod: "password" });
    });

    it("can leave sign-ins out of the list", async () => {
      const { entries } = await entriesFor({ hideAuth: true });
      expect(entries.some((e) => e.type === "user.login")).toBe(false);
    });

    it("stops recording sign-ins of a suspended member", async () => {
      // Given a member who was suspended
      const gone = await world.aPerson("Gone");
      await suspendMember(from(world.owner), world.workspaceId, gone.id);
      const before = await entriesBy(gone);
      // When they sign in
      await recordAuthEvent(db, { userId: gone.id, type: "user.login" });
      // Then nothing new is written
      expect(await entriesBy(gone)).toBe(before);
    });
  });

  describe("reading the log", () => {
    it("pages newest first, with a cursor to the next page", async () => {
      const first = await entriesFor({ limit: 2 });
      expect(first.entries).toHaveLength(2);
      expect(first.nextCursor).toBe(first.entries[1]?.id);
      const next = await entriesFor({ limit: 2, cursor: first.nextCursor ?? undefined });
      expect((next.entries[0]?.id ?? "z") < (first.entries[1]?.id ?? "")).toBe(true);
    });

    it("refuses members", async () => {
      expect(await outcome(listAuditEntries(from(member), world.workspaceId, {}))).toBe(
        "forbidden",
      );
    });

    it("records a refused attempt to read it", async () => {
      await outcome(listAuditEntries(from(member), world.workspaceId, {}));
      const { entries } = await entriesFor({ types: ["audit_log.access_denied"] });
      expect(entries[0]?.actorId).toBe(member.id);
    });
  });

  it("prunes entries past the retention window", async () => {
    // Given every entry of this workspace is 100 days old
    await db
      .update(schema.auditEntry)
      .set({ createdAt: new Date(Date.now() - 100 * DAY) })
      .where(eq(schema.auditEntry.workspaceId, world.workspaceId));
    // When entries older than 90 days are pruned
    expect(await pruneAuditEntries(db, { days: 90 })).toBeGreaterThan(0);
    // Then the log is empty
    expect((await entriesFor()).entries).toHaveLength(0);
  });
});
