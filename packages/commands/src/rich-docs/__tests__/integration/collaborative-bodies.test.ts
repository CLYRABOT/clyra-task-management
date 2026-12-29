import { createDb, runMigrations, schema } from "@clyra/db";
import { newId } from "@clyra/domain";
import { jsonToYUpdate } from "@clyra/richtext";
import { and, asc, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  applyDescriptionSnapshot,
  deleteIssue,
  loadRichDoc,
  richDocAccess,
  saveRichDoc,
  seedRichDoc,
} from "../../../index.ts";
import { aWorld, type Person, type World } from "../../../testing/index.ts";

const url = process.env.DATABASE_URL ?? "";

// Real Yjs states: the dev worker shares this database and renders every saved document.
const yState = (text: string) =>
  jsonToYUpdate({
    type: "doc",
    content: [{ type: "paragraph", content: [{ type: "text", text }] }],
  });

describe.skipIf(!url)("Rich text: collaborative issue descriptions", () => {
  const { db, pool } = createDb(url || "postgres://unused");
  let world: World;
  let outsider: Person;
  let teamId = "";

  const anIssue = (description: string | null = null) =>
    world.anIssue(teamId, { title: "Doc", description });
  const description = (issueId: string) => ({ kind: "issue" as const, id: issueId });

  beforeAll(async () => {
    await runMigrations(url);
    world = await aWorld(db, "Docs");
    outsider = await world.anOutsider();
    teamId = (await world.aTeam("Docs", "DOC")).id;
  });
  afterAll(() => pool.end());

  describe("who may open a description for editing", () => {
    it("lets a workspace member write in an issue's description", async () => {
      const issue = await anIssue();
      expect(await richDocAccess(db, world.owner.id, description(issue.id))).toEqual({
        workspaceId: world.workspaceId,
        canWrite: true,
      });
    });

    it("gives no access to someone outside the workspace", async () => {
      const issue = await anIssue();
      expect(await richDocAccess(db, outsider.id, description(issue.id))).toBeNull();
    });

    it("gives no access to an unknown issue", async () => {
      expect(await richDocAccess(db, world.owner.id, description(newId()))).toBeNull();
    });

    it("gives no access once the issue is deleted", async () => {
      const issue = await anIssue();
      await deleteIssue(world.owner.as, world.workspaceId, issue.id);
      expect(await richDocAccess(db, world.owner.id, description(issue.id))).toBeNull();
    });
  });

  it("keeps the first seed when two servers seed the same document", async () => {
    const name = `issue:${newId()}:description`;
    const first = yState("first");
    const seeded = await seedRichDoc(db, { name, workspaceId: world.workspaceId, state: first });
    const raced = await seedRichDoc(db, {
      name,
      workspaceId: world.workspaceId,
      state: yState("second"),
    });
    expect([...seeded]).toEqual([...first]);
    expect([...raced]).toEqual([...first]);
  });

  describe("saving", () => {
    // Given two saves of an issue's description by the owner
    let issueId = "";
    let name = "";
    const latest = yState("two");
    beforeAll(async () => {
      issueId = (await anIssue()).id;
      name = `issue:${issueId}:description`;
      await saveRichDoc(world.owner.as, {
        name,
        workspaceId: world.workspaceId,
        state: yState("one"),
      });
      await saveRichDoc(world.owner.as, { name, workspaceId: world.workspaceId, state: latest });
    });

    it("keeps the latest state", async () => {
      expect([...((await loadRichDoc(db, name)) ?? [])]).toEqual([...latest]);
    });

    it("announces every save, by the person who saved", async () => {
      const events = await db
        .select()
        .from(schema.outbox)
        .where(
          and(
            eq(schema.outbox.topic, "richdoc.saved"),
            eq(schema.outbox.workspaceId, world.workspaceId),
          ),
        );
      const mine = events.filter((e) => (e.payload as { issueId: string }).issueId === issueId);
      expect(mine).toHaveLength(2);
      expect(mine[0]?.actorId).toBe(world.owner.id);
    });
  });

  describe("the markdown copy of a description", () => {
    // Given an issue described as "old"
    let issueId = "";
    const snapshot = (markdown: string) =>
      applyDescriptionSnapshot(world.owner.as, world.workspaceId, issueId, markdown);
    const descriptionOf = async () =>
      (await db.select().from(schema.issue).where(eq(schema.issue.id, issueId)))[0]?.description;
    beforeAll(async () => {
      issueId = (await anIssue("old")).id;
    });

    it("writes the new markdown when it changed", async () => {
      expect(await snapshot("**new**")).toBe(true);
      expect(await descriptionOf()).toBe("**new**");
    });

    it("writes nothing when the markdown is the same", async () => {
      expect(await snapshot("**new**")).toBe(false);
    });

    it("clears the description when the body is emptied", async () => {
      expect(await snapshot("")).toBe(true);
      expect(await descriptionOf()).toBeNull();
    });

    it("syncs each written change to the issue", async () => {
      const updates = await db
        .select()
        .from(schema.syncAction)
        .where(and(eq(schema.syncAction.modelId, issueId), eq(schema.syncAction.action, "U")))
        .orderBy(asc(schema.syncAction.syncId));
      expect(updates.map((x) => (x.data as { description: string | null }).description)).toEqual([
        "**new**",
        null,
      ]);
    });
  });
});
