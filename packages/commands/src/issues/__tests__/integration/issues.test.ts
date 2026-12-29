import { createDb, runMigrations, schema } from "@clyra/db";
import { type CreateIssueInput, newId } from "@clyra/domain";
import { yStateToJSON, yStateToMarkdown } from "@clyra/richtext";
import { and, asc, eq, gt, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  addTeamMember,
  CommandError,
  createComment,
  createCommentReaction,
  createIssue,
  createIssueRelation,
  createLabel,
  createProject,
  createReaction,
  createTeam,
  createWorkflowState,
  createWorkspace,
  deleteIssue,
  deleteIssueRelation,
  deleteWorkflowState,
  duplicateIssue,
  findIssueByIdentifier,
  loadActor,
  setIssueLabels,
  syncGroupsFor,
  updateIssue,
  updateTeam,
} from "../../../index.ts";

const url = process.env.DATABASE_URL ?? "";

describe.skipIf(!url)("issues", () => {
  const { db, pool } = createDb(url || "postgres://unused");
  const tag = `${Date.now()}${Math.floor(Math.random() * 1e4)}`;
  let owner = "";
  let ws = "";
  let eng = "";
  let ops = "";
  const ctx = () => ({ db, principalId: owner });

  async function makeUser(name: string) {
    const id = newId();
    await db
      .insert(schema.user)
      .values({ id, name, username: id, email: `${name}.${tag}@example.com` });
    await db.insert(schema.principal).values({ id, kind: "user" });
    return id;
  }
  async function addMember(principalId: string, role: "member" | "guest") {
    await db.insert(schema.member).values({ id: newId(), workspaceId: ws, principalId, role });
  }
  const states = (teamId: string) =>
    db
      .select()
      .from(schema.workflowState)
      .where(eq(schema.workflowState.teamId, teamId))
      .orderBy(asc(schema.workflowState.position));
  const input = (over: Partial<CreateIssueInput> = {}): CreateIssueInput => ({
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
    ...over,
  });
  const actionsSince = (syncId: number) =>
    db
      .select()
      .from(schema.syncAction)
      .where(and(eq(schema.syncAction.workspaceId, ws), gt(schema.syncAction.syncId, syncId)))
      .orderBy(asc(schema.syncAction.syncId));
  const head = async () =>
    (await db.select().from(schema.workspace).where(eq(schema.workspace.id, ws)))[0]?.lastSyncId ??
    0;

  beforeAll(async () => {
    await runMigrations(url);
    owner = await makeUser("owner");
    ws =
      (await createWorkspace(ctx(), { name: "Issues", urlKey: `iss-${tag}`, logoUrl: null }))?.id ??
      "";
    eng = (await createTeam(ctx(), ws, { name: "Engineering", key: "ENG" })).id;
    ops = (await createTeam(ctx(), ws, { name: "Operations", key: "OPS" })).id;
  });
  afterAll(() => pool.end());

  it("numbers issues per team, defaults to Todo, and syncs the full row with a client tx id", async () => {
    const before = await head();
    const clientTxId = newId();
    const a = await createIssue({ ...ctx(), clientTxId }, ws, input());
    const b = await createIssue(ctx(), ws, input({ title: "Second" }));
    expect(b.number).toBe(a.number + 1);
    const todo = (await states(eng)).find((s) => s.name === "Todo");
    expect(a.stateId).toBe(todo?.id);
    const acts = await actionsSince(before);
    const insert = acts.find((x) => x.model === "issue" && x.modelId === a.id);
    expect(insert?.action).toBe("I");
    expect(insert?.clientTxId).toBe(clientTxId);
    expect(insert?.syncGroups).toEqual([`team:${eng}`]);
    expect(insert?.data).toMatchObject({ title: "Fix login redirect" });
    expect(acts.some((x) => x.model === "issue_history" && x.modelId)).toBe(true);
  });

  it("a rich description seeds the issue's document; its markdown is derived", async () => {
    const doc = {
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [
            { type: "mention", attrs: { id: owner, label: "Olly" } },
            { type: "text", text: " said in ENG-1:" },
          ],
        },
        {
          type: "blockquote",
          content: [{ type: "paragraph", content: [{ type: "text", text: "wdwd" }] }],
        },
      ],
    };
    const issue = await createIssue(
      ctx(),
      ws,
      input({ description: "ignored", descriptionDoc: doc }),
    );
    expect(issue.description).toBe("@Olly said in ENG-1:\n\n> wdwd");
    const [row] = await db
      .select()
      .from(schema.richDoc)
      .where(eq(schema.richDoc.name, `issue:${issue.id}:description`));
    expect(row && yStateToMarkdown(row.state)).toBe("@Olly said in ENG-1:\n\n> wdwd");
    // The document keeps the mention as a node, not just its text.
    expect(JSON.stringify(yStateToJSON(row?.state ?? new Uint8Array()))).toContain(
      '"type":"mention"',
    );

    const empty = await createIssue(
      ctx(),
      ws,
      input({ descriptionDoc: { type: "doc", content: [{ type: "paragraph" }] } }),
    );
    expect(empty.description).toBeNull();
    await expect(
      createIssue(
        ctx(),
        ws,
        input({ descriptionDoc: { type: "doc", content: [{ type: "nope" }] } }),
      ),
    ).rejects.toMatchObject({ code: "validation", field: "description" });
  });

  it("duplicates an issue with its properties and rich description, plus chosen sub-issues", async () => {
    const label = await createLabel(ctx(), ws, {
      id: newId(),
      teamId: eng,
      name: `Dup ${tag}`,
      color: "#4F46E5",
    });
    const done = (await states(eng)).find((s) => s.type === "completed");
    const doc = {
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [
            { type: "mention", attrs: { id: owner, label: "Olly" } },
            { type: "text", text: " please check" },
          ],
        },
      ],
    };
    const source = await createIssue(
      ctx(),
      ws,
      input({
        title: "Audit billing",
        descriptionDoc: doc,
        stateId: done?.id ?? null,
        assigneeId: owner,
        priority: 1,
        estimate: 3,
        dueDate: "2027-02-01",
        labelIds: [label.id],
      }),
    );
    const kept = await createIssue(ctx(), ws, input({ title: "Kept child", parentId: source.id }));
    const gone = await createIssue(ctx(), ws, input({ title: "Gone child", parentId: source.id }));
    await createIssue(ctx(), ws, input({ title: "Not chosen", parentId: source.id }));
    await deleteIssue(ctx(), ws, gone.id);

    const copyId = newId();
    const keptCopy = newId();
    const { issue, subIssues } = await duplicateIssue(ctx(), ws, {
      id: copyId,
      sourceId: source.id,
      subIssues: [
        { id: keptCopy, sourceId: kept.id },
        { id: newId(), sourceId: gone.id },
      ],
    });
    expect(issue).toMatchObject({
      id: copyId,
      title: "Audit billing",
      assigneeId: owner,
      priority: 1,
      estimate: 3,
      dueDate: "2027-02-01",
      parentId: null,
      completedAt: null,
    });
    expect(issue.number).not.toBe(source.number);
    // A finished issue's copy starts over in the team's default status.
    expect(issue.stateId).not.toBe(done?.id);
    const labels = await db
      .select()
      .from(schema.issueLabel)
      .where(eq(schema.issueLabel.issueId, copyId));
    expect(labels.map((l) => l.labelId)).toEqual([label.id]);
    const [copyDoc] = await db
      .select()
      .from(schema.richDoc)
      .where(eq(schema.richDoc.name, `issue:${copyId}:description`));
    expect(JSON.stringify(yStateToJSON(copyDoc?.state ?? new Uint8Array()))).toContain(
      '"type":"mention"',
    );
    // Only the chosen sub-issue that still exists, under the copy.
    expect(subIssues.map((i) => [i.id, i.title, i.parentId])).toEqual([
      [keptCopy, "Kept child", copyId],
    ]);

    // Someone who can't see the issue can't copy it.
    const stranger = await makeUser("dup-guest");
    await addMember(stranger, "guest");
    await expect(
      duplicateIssue({ db, principalId: stranger }, ws, {
        id: newId(),
        sourceId: source.id,
        subIssues: [],
      }),
    ).rejects.toMatchObject({ code: "not_found" });
  });

  it("updates sync only changed fields and stamp completion", async () => {
    const issue = await createIssue(ctx(), ws, input());
    const done = (await states(eng)).find((s) => s.type === "completed");
    const before = await head();
    const next = await updateIssue(ctx(), ws, issue.id, { stateId: done?.id, priority: 1 });
    expect(next.completedAt).not.toBeNull();
    expect(next.startedAt).not.toBeNull();
    const [u] = (await actionsSince(before)).filter((x) => x.model === "issue");
    expect(u?.action).toBe("U");
    expect(Object.keys(u?.data as object).sort()).toEqual(
      ["completedAt", "priority", "startedAt", "stateId", "updatedAt"].sort(),
    );
  });

  it("moving team renumbers, keeps an alias, drops team labels and emits D + I", async () => {
    const teamLabel = await createLabel(ctx(), ws, {
      id: newId(),
      teamId: eng,
      name: `Backend ${tag}`,
      color: "#4F46E5",
    });
    const wsLabel = await createLabel(ctx(), ws, {
      id: newId(),
      teamId: null,
      name: `Bug ${tag}`,
      color: "#ef4444",
    });
    const issue = await createIssue(ctx(), ws, input({ labelIds: [teamLabel.id, wsLabel.id] }));
    await createReaction(ctx(), ws, { id: newId(), issueId: issue.id, emoji: "🎉" });
    const note = await createComment(ctx(), ws, {
      id: newId(),
      issueId: issue.id,
      body: {
        type: "doc",
        content: [{ type: "paragraph", content: [{ type: "text", text: "Hi" }] }],
      },
    });
    await createCommentReaction(ctx(), ws, { id: newId(), commentId: note.id, emoji: "👀" });
    const before = await head();
    const moved = await updateIssue(ctx(), ws, issue.id, { teamId: ops });
    expect(moved.teamId).toBe(ops);
    const opsStarted = (await states(ops)).find((s) => s.name === "Todo");
    expect(moved.stateId).toBe(opsStarted?.id);

    const acts = (await actionsSince(before)).map((x) => `${x.model}:${x.action}:${x.syncGroups}`);
    expect(acts).toContain(`issue:D:team:${eng}`);
    expect(acts).toContain(`issue:I:team:${ops}`);
    expect(acts).toContain(`issue_label:D:team:${eng}`);
    expect(acts).toContain(`issue_label:I:team:${ops}`);
    // Reactions travel with the issue, like its labels.
    expect(acts).toContain(`issue_reaction:I:team:${ops}`);
    expect(acts).toContain(`comment:I:team:${ops}`);
    expect(acts).toContain(`comment_reaction:I:team:${ops}`);

    const old = await findIssueByIdentifier(ctx(), ws, `ENG-${issue.number}`);
    expect(old.id).toBe(issue.id);
    const fresh = await findIssueByIdentifier(ctx(), ws, `ops-${moved.number}`);
    expect(fresh.id).toBe(issue.id);
    const links = await db
      .select()
      .from(schema.issueLabel)
      .where(eq(schema.issueLabel.issueId, issue.id));
    expect(links.map((l) => l.labelId)).toEqual([wsLabel.id]);
  });

  it("rejects labels from another team and sub-issue loops", async () => {
    const opsLabel = await createLabel(ctx(), ws, {
      id: newId(),
      teamId: ops,
      name: `Infra ${tag}`,
      color: "#22c55e",
    });
    await expect(createIssue(ctx(), ws, input({ labelIds: [opsLabel.id] }))).rejects.toMatchObject({
      code: "validation",
      field: "labelIds",
    });
    const parent = await createIssue(ctx(), ws, input({ title: "Parent" }));
    const child = await createIssue(ctx(), ws, input({ title: "Child", parentId: parent.id }));
    await expect(updateIssue(ctx(), ws, parent.id, { parentId: child.id })).rejects.toMatchObject({
      field: "parentId",
    });
  });

  it("setIssueLabels writes only the difference", async () => {
    const l1 = await createLabel(ctx(), ws, {
      id: newId(),
      teamId: null,
      name: `L1 ${tag}`,
      color: "#111111",
    });
    const l2 = await createLabel(ctx(), ws, {
      id: newId(),
      teamId: null,
      name: `L2 ${tag}`,
      color: "#222222",
    });
    const issue = await createIssue(ctx(), ws, input({ labelIds: [l1.id] }));
    const before = await head();
    await setIssueLabels(ctx(), ws, issue.id, { labelIds: [l2.id] });
    const acts = (await actionsSince(before)).filter((x) => x.model === "issue_label");
    expect(acts.map((x) => x.action).sort()).toEqual(["D", "I"]);
    await setIssueLabels(ctx(), ws, issue.id, { labelIds: [l2.id] });
    expect(await head()).toBe(before + 3); // D, I, history — the no-op call added nothing
  });

  it("guests only see teams they are added to; private teams hide from non-members", async () => {
    const guest = await makeUser("guest");
    await addMember(guest, "guest");
    const g = await loadActor(db, ws, guest);
    expect(g.teamIds.size).toBe(0);
    await expect(createIssue({ db, principalId: guest }, ws, input())).rejects.toMatchObject({
      code: "not_found",
    });

    await addTeamMember(ctx(), ws, eng, { principalId: guest });
    const g2 = await loadActor(db, ws, guest);
    expect([...g2.teamIds]).toEqual([eng]);
    expect(syncGroupsFor(g2)).toContain(`team:${eng}`);
    expect(syncGroupsFor(g2)).not.toContain(`team:${ops}`);
    const made = await createIssue({ db, principalId: guest }, ws, input({ title: "From guest" }));
    expect(made.creatorId).toBe(guest);
    // Being on a team doesn't let a guest manage it: no adding people, no renaming.
    const other = await makeUser("guest2");
    await addMember(other, "guest");
    await expect(
      addTeamMember({ db, principalId: guest }, ws, eng, { principalId: other }),
    ).rejects.toMatchObject({ code: "forbidden" });
    await expect(
      updateTeam({ db, principalId: guest }, ws, eng, { name: "Guest rename" }),
    ).rejects.toMatchObject({ code: "forbidden" });

    const member = await makeUser("member");
    await addMember(member, "member");
    await db.update(schema.team).set({ private: true }).where(eq(schema.team.id, ops));
    const m = await loadActor(db, ws, member);
    expect(m.teamIds.has(eng)).toBe(true);
    expect(m.teamIds.has(ops)).toBe(false);
    await db.update(schema.team).set({ private: false }).where(eq(schema.team.id, ops));
  });

  it("assignees must be able to see the team", async () => {
    const outsider = await makeUser("outsider");
    await expect(createIssue(ctx(), ws, input({ assigneeId: outsider }))).rejects.toBeInstanceOf(
      CommandError,
    );
  });

  it("relations, delete detaching sub-issues, and deleting a status moves its issues", async () => {
    const a = await createIssue(ctx(), ws, input({ title: "A" }));
    const b = await createIssue(ctx(), ws, input({ title: "B", parentId: a.id }));
    const rel = await createIssueRelation(ctx(), ws, {
      id: newId(),
      issueId: a.id,
      relatedIssueId: b.id,
      type: "blocks",
    });
    expect(rel.type).toBe("blocks");
    await expect(
      createIssueRelation(ctx(), ws, {
        id: newId(),
        issueId: a.id,
        relatedIssueId: b.id,
        type: "blocks",
      }),
    ).rejects.toMatchObject({ code: "conflict" });

    await deleteIssue(ctx(), ws, a.id);
    await expect(findIssueByIdentifier(ctx(), ws, `ENG-${a.number}`)).rejects.toMatchObject({
      code: "not_found",
    });
    const [child] = await db.select().from(schema.issue).where(eq(schema.issue.id, b.id));
    expect(child?.parentId).toBeNull();

    const all = await states(eng);
    const review = all.find((s) => s.name === "In Review");
    const progress = all.find((s) => s.name === "In Progress");
    const c = await createIssue(ctx(), ws, input({ stateId: review?.id ?? null }));
    await deleteWorkflowState(ctx(), ws, review?.id ?? "", {
      replacementStateId: progress?.id ?? "",
    });
    const [after] = await db.select().from(schema.issue).where(eq(schema.issue.id, c.id));
    expect(after?.stateId).toBe(progress?.id);
  });

  describe("relations", () => {
    const rel = (
      issueId: string,
      relatedIssueId: string,
      type: "blocks" | "related" | "duplicate",
    ) => createIssueRelation(ctx(), ws, { id: newId(), issueId, relatedIssueId, type });
    const mk = (title: string, teamId = eng) => createIssue(ctx(), ws, input({ title, teamId }));

    it("rejects self links, reverse related/duplicate pairs and blocking loops", async () => {
      const a = await mk("a");
      const b = await mk("b");
      const c = await mk("c");
      await expect(rel(a.id, a.id, "related")).rejects.toMatchObject({ code: "validation" });
      await rel(a.id, b.id, "related");
      await expect(rel(b.id, a.id, "related")).rejects.toMatchObject({ code: "conflict" });
      await rel(a.id, b.id, "duplicate");
      await expect(rel(b.id, a.id, "duplicate")).rejects.toMatchObject({ code: "conflict" });
      await rel(a.id, b.id, "blocks");
      await rel(b.id, c.id, "blocks");
      await expect(rel(b.id, a.id, "blocks")).rejects.toMatchObject({ code: "conflict" });
      await expect(rel(c.id, a.id, "blocks")).rejects.toMatchObject({
        code: "conflict",
        field: "relatedIssueId",
      });
    });

    it("concurrent opposite edits can't create a loop (graph lock)", async () => {
      const a = await mk("ca");
      const b = await mk("cb");
      const blocks = await Promise.allSettled([
        rel(a.id, b.id, "blocks"),
        rel(b.id, a.id, "blocks"),
      ]);
      expect(blocks.filter((r) => r.status === "fulfilled")).toHaveLength(1);
      const parents = await Promise.allSettled([
        updateIssue(ctx(), ws, a.id, { parentId: b.id }),
        updateIssue(ctx(), ws, b.id, { parentId: a.id }),
      ]);
      expect(parents.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    });

    it("the database itself refuses self references", async () => {
      const a = await mk("self");
      await expect(
        db.update(schema.issue).set({ parentId: a.id }).where(eq(schema.issue.id, a.id)),
      ).rejects.toThrow();
    });

    it("a cross-team relation syncs to both teams; deleting an issue deletes its links everywhere", async () => {
      const a = await mk("x-eng");
      const b = await mk("x-ops", ops);
      const before = await head();
      const r = await rel(a.id, b.id, "blocks");
      const ins = (await actionsSince(before)).find((x) => x.modelId === r.id);
      expect(new Set(ins?.syncGroups)).toEqual(new Set([`team:${eng}`, `team:${ops}`]));

      const mid = await head();
      await deleteIssue(ctx(), ws, b.id);
      const del = (await actionsSince(mid)).find((x) => x.modelId === r.id);
      expect(del?.action).toBe("D");
      expect(new Set(del?.syncGroups)).toEqual(new Set([`team:${eng}`, `team:${ops}`]));
      const left = await db
        .select()
        .from(schema.issueRelation)
        .where(eq(schema.issueRelation.id, r.id));
      expect(left).toHaveLength(0);
    });

    it("a team move re-sends the issue's relations to every team that sees either side", async () => {
      const a = await mk("move-a");
      const b = await mk("move-b");
      const r = await rel(a.id, b.id, "related");
      const before = await head();
      await updateIssue(ctx(), ws, a.id, { teamId: ops });
      const acts = await actionsSince(before);
      const order = acts.map((x) => `${x.model}:${x.action}`);
      // D of the old row comes before the I of the moved row and its relation.
      expect(order.indexOf("issue:D")).toBeLessThan(order.indexOf("issue:I"));
      expect(order.indexOf("issue:I")).toBeLessThan(order.indexOf("issue_relation:I"));
      const resent = acts.find((x) => x.model === "issue_relation" && x.modelId === r.id);
      expect(new Set(resent?.syncGroups)).toEqual(new Set([`team:${eng}`, `team:${ops}`]));
    });

    it("either side may remove a link; outsiders can't see it", async () => {
      const a = await mk("rm-a");
      const b = await mk("rm-b", ops);
      const r = await rel(a.id, b.id, "related");
      const stranger = await makeUser("stranger");
      await addMember(stranger, "guest");
      await expect(
        deleteIssueRelation({ db, principalId: stranger }, ws, r.id),
      ).rejects.toMatchObject({
        code: "not_found",
      });
      await deleteIssueRelation(ctx(), ws, r.id);
    });
  });

  it("an admin can't reach into another workspace's teams by id", async () => {
    // The owner of `ws` also owns a second workspace; its team id must not work through `ws`.
    const other = await createWorkspace(ctx(), {
      name: "Other",
      urlKey: `oth-${tag}`,
      logoUrl: null,
    });
    const foreignTeam = (await createTeam(ctx(), other?.id ?? "", { name: "Foreign", key: "FOR" }))
      .id;
    const mate = await makeUser("crossws");
    await addMember(mate, "member");

    const expectNotFound = (p: Promise<unknown>) =>
      expect(p).rejects.toMatchObject({ code: "not_found" });
    await expectNotFound(addTeamMember(ctx(), ws, foreignTeam, { principalId: mate }));
    await expectNotFound(
      createWorkflowState(ctx(), ws, {
        id: newId(),
        teamId: foreignTeam,
        name: "Sneaky",
        type: "started",
        color: "#888888",
      }),
    );
    await expectNotFound(updateTeam(ctx(), ws, foreignTeam, { name: "Renamed" }));

    const rows = await db
      .select()
      .from(schema.teamMember)
      .where(eq(schema.teamMember.teamId, foreignTeam));
    expect(rows.every((r) => r.workspaceId === other?.id)).toBe(true);
    const states = await db
      .select()
      .from(schema.workflowState)
      .where(
        and(eq(schema.workflowState.teamId, foreignTeam), eq(schema.workflowState.name, "Sneaky")),
      );
    expect(states).toHaveLength(0);
  });

  it("issue commands record domain events in the same transaction", async () => {
    const events = async (issueId: string) =>
      db
        .select({ topic: schema.outbox.topic, payload: schema.outbox.payload })
        .from(schema.outbox)
        .where(sql`${schema.outbox.payload}->>'issueId' = ${issueId}`)
        .orderBy(asc(schema.outbox.id));

    const issue = await createIssue(ctx(), ws, input({ title: "Evented" }));
    await updateIssue(ctx(), ws, issue.id, { priority: 1 });
    // A no-op update changes nothing, so it records nothing either.
    await updateIssue(ctx(), ws, issue.id, { priority: 1 });
    await deleteIssue(ctx(), ws, issue.id);

    expect(await events(issue.id)).toEqual([
      {
        topic: "issue.created",
        payload: { issueId: issue.id, teamId: eng, assigneeId: null, parentId: null },
      },
      {
        topic: "issue.updated",
        payload: {
          issueId: issue.id,
          teamId: eng,
          changes: { priority: { from: issue.priority, to: 1 } },
        },
      },
      { topic: "issue.deleted", payload: { issueId: issue.id, teamId: eng } },
    ]);

    // A rejected command leaves no event behind.
    const rejected = input({ title: "" });
    await expect(createIssue(ctx(), ws, rejected)).rejects.toBeInstanceOf(CommandError);
    expect(await events(rejected.id)).toEqual([]);
  });

  it("sub-issues inherit project and cycle, and team rules close parents and sub-issues", async () => {
    const sub = (await createTeam(ctx(), ws, { name: "Subtasks", key: "SUB" })).id;
    const st = await states(sub);
    const of = (type: string, name?: string) => {
      const s = st.find((x) => x.type === type && (!name || x.name === name));
      if (!s) throw new Error(type);
      return s.id;
    };
    const row = async (id: string) =>
      (await db.select().from(schema.issue).where(eq(schema.issue.id, id)))[0];
    const project = await createProject(ctx(), ws, {
      id: newId(),
      name: `Inherit ${tag}`,
      teamIds: [sub],
    });

    // Left out → inherited; given explicitly (even null) → kept; another team → no project.
    const parent = await createIssue(ctx(), ws, input({ teamId: sub, projectId: project.id }));
    const child = await createIssue(ctx(), ws, input({ teamId: sub, parentId: parent.id }));
    expect(child.projectId).toBe(project.id);
    const optedOut = await createIssue(
      ctx(),
      ws,
      input({ teamId: sub, parentId: parent.id, projectId: null }),
    );
    expect(optedOut.projectId).toBeNull();
    const elsewhere = await createIssue(ctx(), ws, input({ teamId: ops, parentId: parent.id }));
    expect(elsewhere.projectId).toBeNull();

    // Rules off: closing every sub-issue leaves the parent alone.
    for (const c of [child, optedOut, elsewhere])
      await updateIssue(ctx(), ws, c.id, {
        stateId:
          c.teamId === sub
            ? of("completed")
            : (await states(ops)).find((x) => x.type === "completed")?.id,
      });
    expect((await row(parent.id))?.stateId).not.toBe(of("completed"));

    // Auto-close parent: the last sub-issue closing completes it, with no actor.
    await updateTeam(ctx(), ws, sub, { autoCloseParent: true, autoCloseChildren: true });
    const p2 = await createIssue(ctx(), ws, input({ teamId: sub }));
    const a = await createIssue(ctx(), ws, input({ teamId: sub, parentId: p2.id }));
    const b = await createIssue(ctx(), ws, input({ teamId: sub, parentId: p2.id }));
    await updateIssue(ctx(), ws, a.id, { stateId: of("canceled") });
    expect((await row(p2.id))?.stateId).not.toBe(of("completed"));
    const before = await head();
    await updateIssue(ctx(), ws, b.id, { stateId: of("completed") });
    expect((await row(p2.id))?.stateId).toBe(of("completed"));
    expect((await row(p2.id))?.completedAt).not.toBeNull();
    const history = await db
      .select()
      .from(schema.issueHistory)
      .where(eq(schema.issueHistory.issueId, p2.id));
    expect(history.some((h) => h.actorId === null && h.kind === "updated")).toBe(true);
    const models = (await actionsSince(before)).map((x) => `${x.model}:${x.action}:${x.modelId}`);
    expect(models).toContain(`issue:U:${p2.id}`);

    // All canceled: the parent stays open.
    const p3 = await createIssue(ctx(), ws, input({ teamId: sub }));
    const c3 = await createIssue(ctx(), ws, input({ teamId: sub, parentId: p3.id }));
    await updateIssue(ctx(), ws, c3.id, { stateId: of("canceled") });
    expect((await row(p3.id))?.stateId).not.toBe(of("completed"));

    // Auto-close sub-issues: canceling the parent cancels open ones, down the tree; closed
    // ones keep their status.
    const top = await createIssue(ctx(), ws, input({ teamId: sub }));
    const mid = await createIssue(ctx(), ws, input({ teamId: sub, parentId: top.id }));
    const leaf = await createIssue(ctx(), ws, input({ teamId: sub, parentId: mid.id }));
    const done = await createIssue(
      ctx(),
      ws,
      input({ teamId: sub, parentId: top.id, stateId: of("completed") }),
    );
    await updateIssue(ctx(), ws, top.id, { stateId: of("canceled") });
    expect((await row(mid.id))?.stateId).toBe(of("canceled"));
    expect((await row(leaf.id))?.stateId).toBe(of("canceled"));
    expect((await row(done.id))?.stateId).toBe(of("completed"));
  });
});
