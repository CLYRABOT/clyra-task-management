import { createDb, runMigrations, schema } from "@clyra/db";
import { newId } from "@clyra/domain";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createAttachment, readableAttachment } from "../../../index.ts";
import { aWorld, outcome, type Person, type World } from "../../../testing/index.ts";

const url = process.env.DATABASE_URL ?? "";

describe.skipIf(!url)("Issues: file attachments", () => {
  const { db, pool } = createDb(url || "postgres://unused");
  let world: World;
  let outsider: Person;
  let teamId = "";

  /** An upload of a small text file to an issue, and the ids the file store was asked to write. */
  const anUpload = (issueId: string, over: { size?: number } = {}) => {
    const stored: string[] = [];
    const input = {
      id: newId(),
      issueId,
      name: "log.txt",
      contentType: "text/plain",
      size: 3,
      ...over,
    };
    const store = async (id: string) => {
      stored.push(id);
    };
    return { input, stored, store };
  };
  const anIssueId = async () => (await world.anIssue(teamId, { title: "Doc" })).id;

  beforeAll(async () => {
    await runMigrations(url);
    world = await aWorld(db, "Files");
    outsider = await world.anOutsider();
    teamId = (await world.aTeam("Docs", "DOC")).id;
  });
  afterAll(() => pool.end());

  it("treats the issue as missing for someone outside the workspace, before storing any bytes", async () => {
    const { input, stored, store } = anUpload(await anIssueId());
    expect(await outcome(createAttachment(outsider.as, input, store))).toBe("not_found");
    expect(stored).toEqual([]);
  });

  it("stores the file and records it in the issue's workspace", async () => {
    const { input, stored, store } = anUpload(await anIssueId());
    const row = await createAttachment(world.owner.as, input, store);
    expect(stored).toEqual([input.id]);
    expect(row.workspaceId).toBe(world.workspaceId);
  });

  it("refuses a file over 25 MB", async () => {
    const { input, store } = anUpload(await anIssueId(), { size: 26 * 1024 * 1024 });
    expect(await outcome(createAttachment(world.owner.as, input, store))).toBe("validation");
  });

  describe("downloading", () => {
    // Given a file attached to an issue
    let issueId = "";
    let attachmentId = "";
    beforeAll(async () => {
      issueId = await anIssueId();
      const { input, store } = anUpload(issueId);
      attachmentId = (await createAttachment(world.owner.as, input, store)).id;
    });

    it("serves the file to someone who sees the issue", async () => {
      expect((await readableAttachment(db, world.owner.id, attachmentId))?.name).toBe("log.txt");
    });

    it("serves nothing to someone outside the workspace", async () => {
      expect(await readableAttachment(db, outsider.id, attachmentId)).toBeNull();
    });

    it("serves nothing for a malformed id", async () => {
      expect(await readableAttachment(db, world.owner.id, "not-a-uuid")).toBeNull();
    });

    it("takes the files of a deleted issue offline", async () => {
      await db
        .update(schema.issue)
        .set({ deletedAt: new Date() })
        .where(eq(schema.issue.id, issueId));
      expect(await readableAttachment(db, world.owner.id, attachmentId)).toBeNull();
    });
  });
});
