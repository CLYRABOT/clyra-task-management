import { createDb, runMigrations, schema } from "@clyra/db";
import { newId } from "@clyra/domain";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createIssueRelation, deleteIssue, deleteIssueRelation } from "../../../index.ts";
import { aWorld, outcome, type World } from "../../../testing/index.ts";

const url = process.env.DATABASE_URL ?? "";
type RelationType = "blocks" | "related" | "duplicate";

describe.skipIf(!url)("Issues: relations between issues", () => {
  const { db, pool } = createDb(url || "postgres://unused");
  let world: World;
  let eng = "";
  let ops = "";

  const relate = (issueId: string, relatedIssueId: string, type: RelationType) =>
    createIssueRelation(world.owner.as, world.workspaceId, {
      id: newId(),
      issueId,
      relatedIssueId,
      type,
    });
  /** Two issues: the first in Engineering, the second in `secondTeam`. */
  const twoIssues = async (secondTeam = eng) => {
    const a = await world.anIssue(eng, { title: "a" });
    const b = await world.anIssue(secondTeam, { title: "b" });
    return [a, b] as const;
  };
  const relationRows = (id: string) =>
    db.select().from(schema.issueRelation).where(eq(schema.issueRelation.id, id));

  beforeAll(async () => {
    await runMigrations(url);
    world = await aWorld(db, "Relations");
    eng = (await world.aTeam("Engineering", "ENG")).id;
    ops = (await world.aTeam("Operations", "OPS")).id;
  });
  afterAll(() => pool.end());

  describe("linking", () => {
    it("lets one issue block another", async () => {
      const [a, b] = await twoIssues();
      const relation = await relate(a.id, b.id, "blocks");
      expect(relation.type).toBe("blocks");
    });

    it("refuses the same link twice", async () => {
      const [a, b] = await twoIssues();
      await relate(a.id, b.id, "blocks");
      expect(await outcome(relate(a.id, b.id, "blocks"))).toBe("conflict");
    });

    it("refuses linking an issue to itself", async () => {
      const [a] = await twoIssues();
      expect(await outcome(relate(a.id, a.id, "related"))).toBe("validation");
    });

    it("refuses a reverse 'related' link: it's the same link", async () => {
      const [a, b] = await twoIssues();
      await relate(a.id, b.id, "related");
      expect(await outcome(relate(b.id, a.id, "related"))).toBe("conflict");
    });

    it("refuses marking two issues duplicates of each other", async () => {
      const [a, b] = await twoIssues();
      await relate(a.id, b.id, "duplicate");
      expect(await outcome(relate(b.id, a.id, "duplicate"))).toBe("conflict");
    });
  });

  describe("blocking loops", () => {
    it("refuses an issue blocking the issue that blocks it", async () => {
      const [a, b] = await twoIssues();
      await relate(a.id, b.id, "blocks");
      expect(await outcome(relate(b.id, a.id, "blocks"))).toBe("conflict");
    });

    it("refuses closing a longer blocking chain into a loop", async () => {
      // Given a blocks b, and b blocks c
      const [a, b] = await twoIssues();
      const c = await world.anIssue(eng, { title: "c" });
      await relate(a.id, b.id, "blocks");
      await relate(b.id, c.id, "blocks");
      // Then c can't block a
      await expect(relate(c.id, a.id, "blocks")).rejects.toMatchObject({
        code: "conflict",
        field: "relatedIssueId",
      });
    });

    it("lets only one of two opposite blocking links made at the same time through", async () => {
      const [a, b] = await twoIssues();
      const results = await Promise.allSettled([
        relate(a.id, b.id, "blocks"),
        relate(b.id, a.id, "blocks"),
      ]);
      expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    });
  });

  describe("across teams", () => {
    it("syncs a link between two teams' issues to both teams", async () => {
      const [a, b] = await twoIssues(ops);
      const head = await world.syncHead();
      const relation = await relate(a.id, b.id, "blocks");
      const insert = (await world.syncedSince(head)).find((x) => x.modelId === relation.id);
      expect(new Set(insert?.syncGroups)).toEqual(new Set([`team:${eng}`, `team:${ops}`]));
    });

    it("deletes an issue's links when the issue is deleted, for both teams", async () => {
      // Given an Engineering issue that blocks an Operations one
      const [a, b] = await twoIssues(ops);
      const relation = await relate(a.id, b.id, "blocks");
      // When the Operations issue is deleted
      const head = await world.syncHead();
      await deleteIssue(world.owner.as, world.workspaceId, b.id);
      // Then the link is gone, and both teams are told
      const deletion = (await world.syncedSince(head)).find((x) => x.modelId === relation.id);
      expect(deletion?.action).toBe("D");
      expect(new Set(deletion?.syncGroups)).toEqual(new Set([`team:${eng}`, `team:${ops}`]));
      expect(await relationRows(relation.id)).toHaveLength(0);
    });
  });

  describe("removing a link", () => {
    it("hides a link from someone who can see neither issue", async () => {
      const [a, b] = await twoIssues(ops);
      const relation = await relate(a.id, b.id, "related");
      const guest = await world.aPerson("Guest", "guest");
      expect(await outcome(deleteIssueRelation(guest.as, world.workspaceId, relation.id))).toBe(
        "not_found",
      );
    });

    it("lets someone who sees the issues remove the link", async () => {
      const [a, b] = await twoIssues(ops);
      const relation = await relate(a.id, b.id, "related");
      expect(
        await outcome(deleteIssueRelation(world.owner.as, world.workspaceId, relation.id)),
      ).toBe("ok");
      expect(await relationRows(relation.id)).toHaveLength(0);
    });
  });
});
