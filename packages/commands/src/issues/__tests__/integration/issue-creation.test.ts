import { createDb, runMigrations, schema } from "@clyra/db";
import { newId } from "@clyra/domain";
import { yStateToJSON, yStateToMarkdown } from "@clyra/richtext";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createIssue, createLabel } from "../../../index.ts";
import { aWorld, outcome, type World } from "../../../testing/index.ts";

const url = process.env.DATABASE_URL ?? "";

/** "@Olly said in ENG-1:" followed by a quote: a description with a mention node in it. */
const aQuoteWithMention = (userId: string) => ({
  type: "doc",
  content: [
    {
      type: "paragraph",
      content: [
        { type: "mention", attrs: { id: userId, label: "Olly" } },
        { type: "text", text: " said in ENG-1:" },
      ],
    },
    {
      type: "blockquote",
      content: [{ type: "paragraph", content: [{ type: "text", text: "wdwd" }] }],
    },
  ],
});

describe.skipIf(!url)("Issues: creating an issue", () => {
  const { db, pool } = createDb(url || "postgres://unused");
  let world: World;
  let eng = "";
  let ops = "";

  const descriptionDoc = async (issueId: string) =>
    (
      await db
        .select()
        .from(schema.richDoc)
        .where(eq(schema.richDoc.name, `issue:${issueId}:description`))
    )[0];

  beforeAll(async () => {
    await runMigrations(url);
    world = await aWorld(db, "Issues");
    eng = (await world.aTeam("Engineering", "ENG")).id;
    ops = (await world.aTeam("Operations", "OPS")).id;
  });
  afterAll(() => pool.end());

  describe("numbering and defaults", () => {
    it("numbers a team's issues one after another", async () => {
      const first = await world.anIssue(eng);
      const second = await world.anIssue(eng, { title: "Second" });
      expect(second.number).toBe(first.number + 1);
    });

    it("puts a new issue in the team's Todo status when none is given", async () => {
      const [todo] = await db
        .select()
        .from(schema.workflowState)
        .where(eq(schema.workflowState.teamId, eng))
        .then((states) => states.filter((s) => s.name === "Todo"));
      const issue = await world.anIssue(eng);
      expect(issue.stateId).toBe(todo?.id);
    });
  });

  describe("sync and history", () => {
    it("syncs the whole new issue to its team, tagged with the client's transaction id", async () => {
      // Given a client that sends its own transaction id
      const head = await world.syncHead();
      const clientTxId = newId();
      // When it creates an issue
      const issue = await createIssue({ ...world.owner.as, clientTxId }, world.workspaceId, {
        id: newId(),
        teamId: eng,
        title: "Fix login redirect",
        description: null,
        stateId: null,
        assigneeId: null,
        priority: 2,
        estimate: null,
        labelIds: [],
        parentId: null,
        dueDate: null,
      });
      // Then the team receives the insert, and the client can match it to its transaction
      const insert = (await world.syncedSince(head)).find(
        (a) => a.model === "issue" && a.modelId === issue.id,
      );
      expect(insert?.action).toBe("I");
      expect(insert?.clientTxId).toBe(clientTxId);
      expect(insert?.syncGroups).toEqual([`team:${eng}`]);
      expect(insert?.data).toMatchObject({ title: "Fix login redirect" });
    });

    it("records the creation in the issue's history", async () => {
      const head = await world.syncHead();
      await world.anIssue(eng);
      const synced = await world.syncedSince(head);
      expect(synced.some((a) => a.model === "issue_history")).toBe(true);
    });
  });

  describe("rich description", () => {
    it("derives the markdown description from the rich document", async () => {
      const issue = await world.anIssue(eng, {
        description: "ignored",
        descriptionDoc: aQuoteWithMention(world.owner.id),
      });
      expect(issue.description).toBe("@Olly said in ENG-1:\n\n> wdwd");
    });

    it("seeds the issue's collaborative document from the rich description", async () => {
      const issue = await world.anIssue(eng, { descriptionDoc: aQuoteWithMention(world.owner.id) });
      const doc = await descriptionDoc(issue.id);
      expect(doc && yStateToMarkdown(doc.state)).toBe("@Olly said in ENG-1:\n\n> wdwd");
    });

    it("keeps a mention in the document as a mention, not just its text", async () => {
      const issue = await world.anIssue(eng, { descriptionDoc: aQuoteWithMention(world.owner.id) });
      const doc = await descriptionDoc(issue.id);
      expect(JSON.stringify(yStateToJSON(doc?.state ?? new Uint8Array()))).toContain(
        '"type":"mention"',
      );
    });

    it("leaves the description empty when the document has no text", async () => {
      const issue = await world.anIssue(eng, {
        descriptionDoc: { type: "doc", content: [{ type: "paragraph" }] },
      });
      expect(issue.description).toBeNull();
    });

    it("refuses a document with nodes the editor doesn't know", async () => {
      await expect(
        world.anIssue(eng, { descriptionDoc: { type: "doc", content: [{ type: "nope" }] } }),
      ).rejects.toMatchObject({ code: "validation", field: "description" });
    });
  });

  describe("what an issue may point to", () => {
    it("refuses a label that belongs to another team", async () => {
      const opsLabel = await createLabel(world.owner.as, world.workspaceId, {
        id: newId(),
        teamId: ops,
        name: "Infra",
        color: "#22c55e",
      });
      await expect(world.anIssue(eng, { labelIds: [opsLabel.id] })).rejects.toMatchObject({
        code: "validation",
        field: "labelIds",
      });
    });

    it("refuses an assignee who can't see the team", async () => {
      const outsider = await world.anOutsider();
      expect(await outcome(world.anIssue(eng, { assigneeId: outsider.id }))).toBe("validation");
    });
  });
});
