import { createDb, runMigrations, schema } from "@clyra/db";
import { newId } from "@clyra/domain";
import { jsonToYUpdate } from "@clyra/richtext";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  applyDocumentSnapshot,
  createDocument,
  listDocumentSubscribers,
  saveRichDoc,
  setDocumentSubscriber,
  shareDocument,
} from "../../../index.ts";
import { aWorld, outcome, type Person, type World } from "../../../testing/index.ts";

const url = process.env.DATABASE_URL ?? "";

describe.skipIf(!url)("Documents: followers and what they hear about", () => {
  const { db, pool } = createDb(url || "postgres://unused");
  let world: World;
  let member: Person;

  const anOwnersDocument = async (title = "Spec") =>
    (await createDocument(world.owner.as, world.workspaceId, { id: newId(), title })).id;
  const followers = async (by: Person, documentId: string) =>
    (await listDocumentSubscribers(by.as, world.workspaceId, documentId)).sort();
  const follow = (by: Person, documentId: string, who: Person, subscribed: boolean) =>
    setDocumentSubscriber(by.as, world.workspaceId, documentId, { userId: who.id, subscribed });
  const shareWithMember = (documentId: string) =>
    shareDocument(world.owner.as, world.workspaceId, documentId, {
      principalId: member.id,
      role: "viewer",
    });
  const events = async (topic: string, documentId: string) =>
    (
      await db
        .select()
        .from(schema.outbox)
        .where(
          and(eq(schema.outbox.topic, topic), eq(schema.outbox.workspaceId, world.workspaceId)),
        )
    ).filter((r) => (r.payload as { documentId?: string }).documentId === documentId);

  beforeAll(async () => {
    await runMigrations(url);
    world = await aWorld(db, "Notify");
    member = await world.aPerson("Member", "member");
  });
  afterAll(() => pool.end());

  describe("following", () => {
    it("makes the creator a follower", async () => {
      const d = await anOwnersDocument();
      expect(await followers(world.owner, d)).toEqual([world.owner.id]);
    });

    it("refuses adding a follower who can't open the document", async () => {
      const d = await anOwnersDocument();
      expect(await outcome(follow(world.owner, d, member, true))).toBe("validation");
    });

    it("adds a teammate the document is shared with", async () => {
      const d = await anOwnersDocument();
      await shareWithMember(d);
      await follow(world.owner, d, member, true);
      expect(await followers(member, d)).toEqual([world.owner.id, member.id].sort());
    });

    it("lets a follower take someone else off the followers", async () => {
      const d = await anOwnersDocument();
      await shareWithMember(d);
      await follow(world.owner, d, member, true);
      await follow(member, d, world.owner, false);
      expect(await followers(world.owner, d)).toEqual([member.id]);
    });

    it("tells the person a document was shared with", async () => {
      const d = await anOwnersDocument();
      await shareWithMember(d);
      expect(await events("document.shared", d)).toHaveLength(1);
    });
  });

  describe("change notifications", () => {
    // Saves of the markdown copy, in order, on one document
    let d = "";
    const snapshot = (markdown: string) =>
      applyDocumentSnapshot(world.owner.as, world.workspaceId, d, markdown);
    beforeAll(async () => {
      d = await anOwnersDocument("Notes");
    });

    it("stays quiet about a small edit", async () => {
      await snapshot("short");
      expect(await events("document.changed", d)).toHaveLength(0);
    });

    it("announces a change once edits add up to about 200 characters", async () => {
      await snapshot(`short ${"x".repeat(250)}`);
      expect(await events("document.changed", d)).toHaveLength(1);
    });

    it("stays quiet about another big edit in the same window, but counts it for later", async () => {
      await snapshot(`short ${"y".repeat(300)}`);
      expect(await events("document.changed", d)).toHaveLength(1);
      const [row] = await db.select().from(schema.document).where(eq(schema.document.id, d));
      expect(row?.changeChars).toBeGreaterThan(200);
    });
  });

  describe("mentions in the body", () => {
    // Given a workspace document whose body mentions a member
    let d = "";
    beforeAll(async () => {
      d = (
        await createDocument(world.owner.as, world.workspaceId, {
          id: newId(),
          title: "Wide",
          place: { container: "workspace" },
        })
      ).id;
      await saveRichDoc(world.owner.as, {
        name: `document:${d}:body`,
        workspaceId: world.workspaceId,
        state: jsonToYUpdate({
          type: "doc",
          content: [
            {
              type: "paragraph",
              content: [
                { type: "text", text: "cc " },
                { type: "mention", attrs: { id: member.id, label: "member" } },
              ],
            },
          ],
        }),
      });
    });

    it("makes a mentioned person who can open the document a follower", async () => {
      expect(await listDocumentSubscribers(world.owner.as, world.workspaceId, d)).toContain(
        member.id,
      );
    });

    it("passes the mentioned people on with the save, for their notification", async () => {
      const [saved] = await events("richdoc.saved", d);
      expect(
        (saved?.payload as { mentionedUserIds?: string[] } | undefined)?.mentionedUserIds,
      ).toEqual([member.id]);
    });
  });
});
