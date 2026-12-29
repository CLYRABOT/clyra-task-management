import { createDb, runMigrations, schema } from "@clyra/db";
import { newId } from "@clyra/domain";
import { eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  archiveLabel,
  convertLabelToGroup,
  createIssue,
  createLabel,
  createTeam,
  createWorkspace,
  mergeLabels,
  setIssueLabels,
} from "../../../index.ts";

const url = process.env.DATABASE_URL ?? "";

describe.skipIf(!url)("label archive, merge and convert", () => {
  const { db, pool } = createDb(url || "postgres://unused");
  const tag = `${Date.now()}${Math.floor(Math.random() * 1e4)}`;
  let owner = "";
  let member = "";
  let ws = "";
  let eng = "";
  let design = "";
  const as = (principalId: string) => ({ db, principalId });

  async function makeUser(name: string) {
    const id = newId();
    await db
      .insert(schema.user)
      .values({ id, name, username: id, email: `${name}.${tag}@example.com` });
    await db.insert(schema.principal).values({ id, kind: "user" });
    return id;
  }
  const label = async (
    name: string,
    opts: { teamId?: string | null; isGroup?: boolean; parentId?: string | null } = {},
  ) =>
    (
      await createLabel(as(owner), ws, {
        id: newId(),
        name: `${name}-${Math.floor(Math.random() * 1e6)}`,
        color: "#4f46e5",
        teamId: opts.teamId ?? null,
        isGroup: opts.isGroup ?? false,
        parentId: opts.parentId ?? null,
      })
    ).id;
  const issue = async (teamId: string, labelIds: string[] = []) =>
    (
      await createIssue(as(owner), ws, {
        id: newId(),
        teamId,
        title: "Labelled",
        description: null,
        stateId: null,
        assigneeId: null,
        priority: 0,
        estimate: null,
        labelIds,
        parentId: null,
        dueDate: null,
      })
    ).id;
  const labelsOf = async (issueId: string) =>
    (
      await db
        .select({ labelId: schema.issueLabel.labelId })
        .from(schema.issueLabel)
        .where(eq(schema.issueLabel.issueId, issueId))
    )
      .map((r) => r.labelId)
      .sort();
  const row = async (id: string) =>
    (await db.select().from(schema.label).where(eq(schema.label.id, id)))[0];

  beforeAll(async () => {
    await runMigrations(url);
    owner = await makeUser("owner");
    member = await makeUser("member");
    ws =
      (await createWorkspace(as(owner), { name: "Labels", urlKey: `lbl-${tag}`, logoUrl: null }))
        ?.id ?? "";
    eng = (await createTeam(as(owner), ws, { name: "Engineering", key: "ENG" })).id;
    design = (await createTeam(as(owner), ws, { name: "Design", key: "DES" })).id;
    await db
      .insert(schema.member)
      .values({ id: newId(), workspaceId: ws, principalId: member, role: "member" });
  });
  afterAll(() => pool.end());

  it("keeps an archived label on its issues but refuses to apply it again", async () => {
    const bug = await label("bug");
    const other = await label("other");
    const kept = await issue(eng, [bug]);
    await archiveLabel(as(owner), ws, bug, { archived: true });
    expect((await row(bug))?.archivedAt).not.toBeNull();

    // Editing the issue's other labels leaves the archived one where it is.
    await setIssueLabels(as(owner), ws, kept, { labelIds: [bug, other] });
    expect(await labelsOf(kept)).toEqual([bug, other].sort());

    const fresh = await issue(eng);
    await expect(setIssueLabels(as(owner), ws, fresh, { labelIds: [bug] })).rejects.toThrow(
      /archived/,
    );
    await expect(issue(eng, [bug])).rejects.toThrow(/archived/);

    await archiveLabel(as(owner), ws, bug, { archived: false });
    await setIssueLabels(as(owner), ws, fresh, { labelIds: [bug] });
    expect(await labelsOf(fresh)).toEqual([bug]);
  });

  it("archives a group with its labels; unarchiving a label brings its group back", async () => {
    const group = await label("area", { isGroup: true });
    const a = await label("a", { parentId: group });
    const b = await label("b", { parentId: group });
    await archiveLabel(as(owner), ws, group, { archived: true });
    for (const id of [group, a, b]) expect((await row(id))?.archivedAt).not.toBeNull();
    await archiveLabel(as(owner), ws, a, { archived: false });
    expect((await row(a))?.archivedAt).toBeNull();
    expect((await row(group))?.archivedAt).toBeNull();
    expect((await row(b))?.archivedAt).not.toBeNull();
  });

  it("merges labels: issues get the target once and the sources are deleted", async () => {
    const target = await label("defect");
    const s1 = await label("bug2");
    const s2 = await label("bugfix", { teamId: eng });
    const both = await issue(eng, [target, s1]);
    const two = await issue(eng, [s1, s2]);
    const none = await issue(eng, []);

    const result = await mergeLabels(as(owner), ws, target, { sourceIds: [s1, s2, target] });
    expect(result).toEqual({ merged: 2, issuesRelabelled: 2 });
    expect(await labelsOf(both)).toEqual([target]);
    expect(await labelsOf(two)).toEqual([target]);
    expect(await labelsOf(none)).toEqual([]);
    const left = await db
      .select({ id: schema.label.id })
      .from(schema.label)
      .where(inArray(schema.label.id, [s1, s2]));
    expect(left).toEqual([]);
  });

  it("refuses merges that would put a label where its team can't use it", async () => {
    const engLabel = await label("eng-only", { teamId: eng });
    const designLabel = await label("design-only", { teamId: design });
    await expect(
      mergeLabels(as(owner), ws, engLabel, { sourceIds: [designLabel] }),
    ).rejects.toThrow(/same team/);
    const group = await label("kind", { isGroup: true });
    await expect(mergeLabels(as(owner), ws, group, { sourceIds: [engLabel] })).rejects.toThrow(
      /groups can't be merged/,
    );
  });

  it("refuses a merge that would give an issue two labels of one group", async () => {
    const group = await label("priority", { isGroup: true });
    const high = await label("high", { parentId: group });
    const low = await label("low", { parentId: group });
    const loose = await label("urgent");
    await issue(eng, [low, loose]);
    await expect(mergeLabels(as(owner), ws, high, { sourceIds: [loose] })).rejects.toThrow(
      /another label/,
    );
  });

  it("only lets people who manage labels archive or merge workspace labels", async () => {
    const a = await label("ws-a");
    const b = await label("ws-b");
    await expect(archiveLabel(as(member), ws, a, { archived: true })).rejects.toThrow();
    await expect(mergeLabels(as(member), ws, a, { sourceIds: [b] })).rejects.toThrow();
  });

  it("converts an unused label into a group, but not one that's on issues", async () => {
    const unused = await label("platform");
    const group = await convertLabelToGroup(as(owner), ws, unused);
    expect(group.isGroup).toBe(true);

    const used = await label("ops");
    await issue(eng, [used]);
    await expect(convertLabelToGroup(as(owner), ws, used)).rejects.toThrow(/on 1 issue/);

    const child = await label("child", { parentId: unused });
    await expect(convertLabelToGroup(as(owner), ws, child)).rejects.toThrow(/out of its group/);
  });
});
