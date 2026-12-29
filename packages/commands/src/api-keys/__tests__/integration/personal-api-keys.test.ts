import { createDb, runMigrations, schema } from "@clyra/db";
import { newId } from "@clyra/domain";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createApiKey,
  createWorkspace,
  listApiKeys,
  listAuditEntries,
  loadActor,
  requireRole,
  resolveApiKey,
  revokeApiKey,
  suspendMember,
} from "../../../index.ts";
import { aWorld, outcome, type Person, type World } from "../../../testing/index.ts";

const url = process.env.DATABASE_URL ?? "";

describe.skipIf(!url)("Personal API keys", () => {
  const { db, pool } = createDb(url || "postgres://unused");
  let world: World;
  let member: Person;
  let otherWorkspace = "";
  let eng = "";
  let ops = "";

  const aKey = (by: Person, input: Parameters<typeof createApiKey>[2] = { label: "CI" }) =>
    createApiKey(by.as, world.workspaceId, input);
  /** The context of a request made with `secret`, on behalf of its owner. */
  const viaKey = async (secret: string) => {
    const resolved = await resolveApiKey(db, secret);
    return { db, principalId: resolved?.principalId ?? "", apiKey: resolved?.grant };
  };

  beforeAll(async () => {
    await runMigrations(url);
    world = await aWorld(db, "Keys");
    otherWorkspace =
      (
        await createWorkspace(world.owner.as, {
          name: "Other",
          urlKey: `oth-${world.tag}`,
          logoUrl: null,
        })
      )?.id ?? "";
    eng = (await world.aTeam("Engineering", "ENG")).id;
    ops = (await world.aTeam("Operations", "OPS")).id;
    member = await world.aPerson("Member");
  });
  afterAll(() => pool.end());

  describe("creating a key", () => {
    let key: Awaited<ReturnType<typeof createApiKey>>["key"];
    let secret = "";
    beforeAll(async () => {
      ({ key, secret } = await aKey(world.owner, { label: "CI", scope: "write" }));
    });

    it("shows a secret that starts with clyra_ and the key's prefix", () => {
      expect(secret.startsWith("clyra_")).toBe(true);
      expect(secret.startsWith(key.prefix)).toBe(true);
    });

    it("stores only a hash of the secret", async () => {
      const [row] = await db.select().from(schema.apiKey).where(eq(schema.apiKey.id, key.id));
      expect(row?.tokenHash).not.toContain(secret);
    });

    it("never shows the secret again in the key list", async () => {
      expect(JSON.stringify(await listApiKeys(world.owner.as, world.workspaceId))).not.toContain(
        secret,
      );
    });

    it("records the new key in the audit log", async () => {
      const { entries } = await listAuditEntries(world.owner.as, world.workspaceId, {
        types: ["api_key.created"],
      });
      expect(entries[0]?.metadata).toMatchObject({ keyId: key.id, scope: "write" });
    });
  });

  describe("using a key", () => {
    it("acts as its owner in its workspace", async () => {
      const { secret } = await aKey(world.owner, { label: "CI", scope: "write" });
      expect(await resolveApiKey(db, secret)).toMatchObject({
        principalId: world.owner.id,
        grant: { workspaceId: world.workspaceId },
      });
    });

    it("refuses a secret that is off by a character", async () => {
      const { secret } = await aKey(world.owner);
      expect(await resolveApiKey(db, `${secret}x`)).toBeNull();
    });

    it("records when it was last used", async () => {
      const { key, secret } = await aKey(world.owner);
      await resolveApiKey(db, secret);
      const [row] = await db.select().from(schema.apiKey).where(eq(schema.apiKey.id, key.id));
      expect(row?.lastUsedAt).not.toBeNull();
    });
  });

  describe("what a key may do", () => {
    it("caps a write key below admin, even for an owner", async () => {
      const ctx = await viaKey((await aKey(world.owner, { label: "w", scope: "write" })).secret);
      expect(await outcome(requireRole(db, world.workspaceId, ctx, ["owner", "admin"]))).toBe(
        "forbidden",
      );
    });

    it("holds a key to its own workspace", async () => {
      const ctx = await viaKey((await aKey(world.owner, { label: "w", scope: "write" })).secret);
      const elsewhere = requireRole(db, otherWorkspace, ctx, ["owner", "admin", "member"]);
      expect(await outcome(elsewhere)).toBe("not_found");
    });

    it("lets an owner's admin key act as owner", async () => {
      const { secret } = await aKey(world.owner, { label: "a", scope: "admin", teamIds: [eng] });
      const ctx = await viaKey(secret);
      expect(await outcome(requireRole(db, world.workspaceId, ctx, ["owner"]))).toBe("ok");
    });

    it("limits a key made for some teams to those teams", async () => {
      const { secret } = await aKey(world.owner, { label: "a", scope: "admin", teamIds: [eng] });
      const actor = await loadActor(db, world.workspaceId, await viaKey(secret));
      expect([...actor.teamIds]).toEqual([eng]);
      expect(actor.teamIds.has(ops)).toBe(false);
    });
  });

  describe("keys members can't make", () => {
    it("refuses admin keys for members", async () => {
      expect(await outcome(aKey(member, { label: "x", scope: "admin" }))).toBe("forbidden");
    });

    it("refuses teams the member can't see", async () => {
      expect(await outcome(aKey(member, { label: "x", teamIds: [newId()] }))).toBe("validation");
    });

    it("refuses a key making another key", async () => {
      const ctx = await viaKey((await aKey(member, { label: "m", scope: "write" })).secret);
      expect(await outcome(createApiKey(ctx, world.workspaceId, { label: "y" }))).toBe("forbidden");
    });
  });

  describe("revoking and listing keys", () => {
    it("hides another person's key from a member who tries to revoke it", async () => {
      const owners = await aKey(world.owner, { label: "owner's" });
      const revoke = revokeApiKey(member.as, world.workspaceId, owners.key.id);
      expect(await outcome(revoke)).toBe("not_found");
    });

    describe("a member's key the owner revoked", () => {
      let revoked: Awaited<ReturnType<typeof createApiKey>>;
      beforeAll(async () => {
        revoked = await aKey(member, { label: "revoke me" });
        await revokeApiKey(world.owner.as, world.workspaceId, revoked.key.id);
      });

      it("stops working", async () => {
        expect(await resolveApiKey(db, revoked.secret)).toBeNull();
      });

      it("leaves the member's key list", async () => {
        const mine = await listApiKeys(member.as, world.workspaceId);
        expect(mine.map((k) => k.id)).not.toContain(revoked.key.id);
      });
    });

    it("refuses members the list of everyone's keys", async () => {
      expect(await outcome(listApiKeys(member.as, world.workspaceId, { all: true }))).toBe(
        "forbidden",
      );
    });

    it("lists everyone's keys to admins", async () => {
      const members = await aKey(member, { label: "member's" });
      const owners = await aKey(world.owner, { label: "owner's" });
      const all = await listApiKeys(world.owner.as, world.workspaceId, { all: true });
      expect(all.map((k) => k.id)).toEqual(expect.arrayContaining([members.key.id, owners.key.id]));
      expect(all.length).toBeGreaterThan(2);
    });
  });

  it("stops an expired key working", async () => {
    const { key, secret } = await aKey(member, { label: "expiring" });
    await db
      .update(schema.apiKey)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(schema.apiKey.id, key.id));
    expect(await resolveApiKey(db, secret)).toBeNull();
  });

  it("stops a key working once its owner is suspended", async () => {
    const leaving = await world.aPerson("Leaving");
    const { secret } = await aKey(leaving, { label: "suspended" });
    expect(await resolveApiKey(db, secret)).not.toBeNull();
    await suspendMember(world.owner.as, world.workspaceId, leaving.id);
    expect(await resolveApiKey(db, secret)).toBeNull();
  });
});
