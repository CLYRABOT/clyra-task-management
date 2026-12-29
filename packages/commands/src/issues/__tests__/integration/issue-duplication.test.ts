import { createDb, runMigrations, schema } from "@clyra/db";
import { newId } from "@clyra/domain";
import { yStateToJSON } from "@clyra/richtext";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createLabel, deleteIssue, duplicateIssue } from "../../../index.ts";
import { aWorld, outcome, type World } from "../../../testing/index.ts";

const url = process.env.DATABASE_URL ?? "";

describe.skipIf(!url)("Issues: duplicating an issue", () => {
  const { db, pool } = createDb(url || "postgres://unused");
  let world: World;
  let eng = "";
  let labelId = "";
  let doneId = "";
  let todoId = "";

  // A finished "Audit billing" issue with every property set and three sub-issues, one of them
  // deleted; copied once with two of its sub-issues chosen.
  let source: Awaited<ReturnType<World["anIssue"]>>;
  let copy: Awaited<ReturnType<typeof duplicateIssue>>;
  const copyId = newId();
  const keptCopyId = newId();

  beforeAll(async () => {
    await runMigrations(url);
    world = await aWorld(db, "Duplicates");
    eng = (await world.aTeam("Engineering", "ENG")).id;
    const states = await db
      .select()
      .from(schema.workflowState)
      .where(eq(schema.workflowState.teamId, eng));
    doneId = states.find((s) => s.name === "Done")?.id ?? "";
    todoId = states.find((s) => s.name === "Todo")?.id ?? "";
    labelId = (
      await createLabel(world.owner.as, world.workspaceId, {
        id: newId(),
        teamId: eng,
        name: "Billing",
        color: "#4F46E5",
      })
    ).id;

    // Given a finished issue with labels, a mention in its description and sub-issues
    source = await world.anIssue(eng, {
      title: "Audit billing",
      descriptionDoc: {
        type: "doc",
        content: [
          {
            type: "paragraph",
            content: [
              { type: "mention", attrs: { id: world.owner.id, label: "Olly" } },
              { type: "text", text: " please check" },
            ],
          },
        ],
      },
      stateId: doneId,
      assigneeId: world.owner.id,
      priority: 1,
      estimate: 3,
      dueDate: "2027-02-01",
      labelIds: [labelId],
    });
    const kept = await world.anIssue(eng, { title: "Kept child", parentId: source.id });
    const gone = await world.anIssue(eng, { title: "Gone child", parentId: source.id });
    await world.anIssue(eng, { title: "Not chosen", parentId: source.id });
    await deleteIssue(world.owner.as, world.workspaceId, gone.id);

    // When it's duplicated with the kept and the deleted sub-issue chosen
    copy = await duplicateIssue(world.owner.as, world.workspaceId, {
      id: copyId,
      sourceId: source.id,
      subIssues: [
        { id: keptCopyId, sourceId: kept.id },
        { id: newId(), sourceId: gone.id },
      ],
    });
  });
  afterAll(() => pool.end());

  it("copies the title, assignee, priority, estimate and due date, as a top-level open issue", () => {
    expect(copy.issue).toMatchObject({
      id: copyId,
      title: "Audit billing",
      assigneeId: world.owner.id,
      priority: 1,
      estimate: 3,
      dueDate: "2027-02-01",
      parentId: null,
      completedAt: null,
    });
  });

  it("gives the copy its own number", () => {
    expect(copy.issue.number).not.toBe(source.number);
  });

  it("starts a finished issue's copy over in the team's default status", () => {
    expect(copy.issue.stateId).not.toBe(doneId);
    expect(copy.issue.stateId).toBe(todoId);
  });

  it("copies the labels", async () => {
    const labels = await db
      .select()
      .from(schema.issueLabel)
      .where(eq(schema.issueLabel.issueId, copyId));
    expect(labels.map((l) => l.labelId)).toEqual([labelId]);
  });

  it("copies the rich description, mentions included", async () => {
    const [doc] = await db
      .select()
      .from(schema.richDoc)
      .where(eq(schema.richDoc.name, `issue:${copyId}:description`));
    expect(JSON.stringify(yStateToJSON(doc?.state ?? new Uint8Array()))).toContain(
      '"type":"mention"',
    );
  });

  it("copies only the chosen sub-issues that still exist, under the copy", () => {
    expect(copy.subIssues.map((i) => [i.id, i.title, i.parentId])).toEqual([
      [keptCopyId, "Kept child", copyId],
    ]);
  });

  it("hides the issue from a guest who can't see it, so they can't copy it", async () => {
    const guest = await world.aPerson("Guest", "guest");
    expect(
      await outcome(
        duplicateIssue(guest.as, world.workspaceId, {
          id: newId(),
          sourceId: source.id,
          subIssues: [],
        }),
      ),
    ).toBe("not_found");
  });
});
