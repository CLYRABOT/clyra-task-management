import { createDb, runMigrations, schema } from "@clyra/db";
import { newId } from "@clyra/domain";
import { jsonToYUpdate } from "@clyra/richtext";
import { and, asc, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  applyDescriptionSnapshot,
  createAttachment,
  createIssue,
  createReaction,
  createTeam,
  createWorkspace,
  deleteIssue,
  deleteReaction,
  loadRichDoc,
  readableAttachment,
  richDocAccess,
  saveRichDoc,
  seedRichDoc,
} from "../../../index.ts";

const url = process.env.DATABASE_URL ?? "";

// Real Yjs states: the dev worker shares this database and renders every saved document.
const yState = (text: string) =>
  jsonToYUpdate({
    type: "doc",
    content: [{ type: "paragraph", content: [{ type: "text", text }] }],
  });

describe.skipIf(!url)("rich docs", () => {
  const { db, pool } = createDb(url || "postgres://unused");
  const tag = `${Date.now()}${Math.floor(Math.random() * 1e4)}`;
  let owner = "";
  let outsider = "";
  let ws = "";
  let team = "";
  const ctx = () => ({ db, principalId: owner });

  async function makeUser(name: string) {
    const id = newId();
    await db
      .insert(schema.user)
      .values({ id, name, username: id, email: `${name}.${tag}@example.com` });
    await db.insert(schema.principal).values({ id, kind: "user" });
    return id;
  }
  const issue = (description: string | null = null) =>
    createIssue(ctx(), ws, {
      id: newId(),
      teamId: team,
      title: "Doc",
      description,
      stateId: null,
      assigneeId: null,
      priority: 0,
      estimate: null,
      labelIds: [],
      parentId: null,
      dueDate: null,
    });

  beforeAll(async () => {
    await runMigrations(url);
    owner = await makeUser("owner");
    outsider = await makeUser("outsider");
    ws =
      (await createWorkspace(ctx(), { name: "Docs", urlKey: `doc-${tag}`, logoUrl: null }))?.id ??
      "";
    team = (await createTeam(ctx(), ws, { name: "Docs", key: "DOC" })).id;
  });
  afterAll(() => pool.end());

  it("grants access to members only, and not to deleted or unknown issues", async () => {
    const a = await issue();
    expect(await richDocAccess(db, owner, { kind: "issue", id: a.id })).toEqual({
      workspaceId: ws,
      canWrite: true,
    });
    expect(await richDocAccess(db, outsider, { kind: "issue", id: a.id })).toBeNull();
    expect(await richDocAccess(db, owner, { kind: "issue", id: newId() })).toBeNull();
    await deleteIssue(ctx(), ws, a.id);
    expect(await richDocAccess(db, owner, { kind: "issue", id: a.id })).toBeNull();
  });

  it("records attachments for writers and shows them only to people who see the issue", async () => {
    const a = await issue();
    const input = {
      id: newId(),
      issueId: a.id,
      name: "log.txt",
      contentType: "text/plain",
      size: 3,
    };
    const stored: string[] = [];
    const store = async (id: string) => {
      stored.push(id);
    };
    await expect(
      createAttachment({ db, principalId: outsider }, input, store),
    ).rejects.toMatchObject({ code: "not_found" });
    // Rejected before the bytes are written.
    expect(stored).toEqual([]);
    const row = await createAttachment(ctx(), input, store);
    expect(stored).toEqual([input.id]);
    expect(row.workspaceId).toBe(ws);
    expect((await readableAttachment(db, owner, row.id))?.name).toBe("log.txt");
    expect(await readableAttachment(db, outsider, row.id)).toBeNull();
    expect(await readableAttachment(db, owner, "not-a-uuid")).toBeNull();
    await expect(
      createAttachment(ctx(), { ...input, id: newId(), size: 26 * 1024 * 1024 }, store),
    ).rejects.toMatchObject({ code: "validation" });
    // A deleted issue takes its files offline.
    await db.update(schema.issue).set({ deletedAt: new Date() }).where(eq(schema.issue.id, a.id));
    expect(await readableAttachment(db, owner, row.id)).toBeNull();
  });

  it("reactions: one per person per emoji, only removable by their author, synced to the team", async () => {
    const a = await issue();
    const input = { id: newId(), issueId: a.id, emoji: "✅" };
    const r = await createReaction(ctx(), ws, input);
    expect(r).toMatchObject({ emoji: "✅", userId: owner });
    await expect(createReaction(ctx(), ws, { ...input, id: newId() })).rejects.toMatchObject({
      code: "conflict",
    });
    for (const emoji of ["hi", "✅ and some text"])
      await expect(
        createReaction(ctx(), ws, { ...input, id: newId(), emoji }),
      ).rejects.toMatchObject({ code: "validation" });
    expect((await createReaction(ctx(), ws, { ...input, id: newId(), emoji: "1️⃣" })).emoji).toBe(
      "1️⃣",
    );
    await expect(
      createReaction({ db, principalId: outsider }, ws, { ...input, id: newId() }),
    ).rejects.toMatchObject({
      code: "not_found",
    });
    await expect(deleteReaction({ db, principalId: outsider }, ws, r.id)).rejects.toBeTruthy();
    await deleteReaction(ctx(), ws, r.id);
    const actions = await db
      .select()
      .from(schema.syncAction)
      .where(
        and(eq(schema.syncAction.modelId, r.id), eq(schema.syncAction.model, "issue_reaction")),
      )
      .orderBy(asc(schema.syncAction.syncId));
    expect(actions.map((x) => [x.action, x.syncGroups])).toEqual([
      ["I", [`team:${team}`]],
      ["D", [`team:${team}`]],
    ]);
  });

  it("keeps the first seed when two servers seed the same document", async () => {
    const name = `issue:${newId()}:description`;
    const a = yState("first");
    const first = await seedRichDoc(db, { name, workspaceId: ws, state: a });
    const second = await seedRichDoc(db, { name, workspaceId: ws, state: yState("second") });
    expect([...first]).toEqual([...a]);
    expect([...second]).toEqual([...a]);
  });

  it("saves state and emits richdoc.saved in the same transaction", async () => {
    const a = await issue();
    const name = `issue:${a.id}:description`;
    const latest = yState("two");
    await saveRichDoc(ctx(), { name, workspaceId: ws, state: yState("one") });
    await saveRichDoc(ctx(), { name, workspaceId: ws, state: latest });
    expect([...((await loadRichDoc(db, name)) ?? [])]).toEqual([...latest]);
    const events = await db
      .select()
      .from(schema.outbox)
      .where(and(eq(schema.outbox.topic, "richdoc.saved"), eq(schema.outbox.workspaceId, ws)));
    const mine = events.filter((e) => (e.payload as { issueId: string }).issueId === a.id);
    expect(mine).toHaveLength(2);
    expect(mine[0]?.actorId).toBe(owner);
  });

  it("writes the snapshot only when the markdown changed, and syncs it", async () => {
    const a = await issue("old");
    expect(await applyDescriptionSnapshot(ctx(), ws, a.id, "**new**")).toBe(true);
    expect(await applyDescriptionSnapshot(ctx(), ws, a.id, "**new**")).toBe(false);
    const [row] = await db.select().from(schema.issue).where(eq(schema.issue.id, a.id));
    expect(row?.description).toBe("**new**");
    expect(await applyDescriptionSnapshot(ctx(), ws, a.id, "")).toBe(true);
    const [cleared] = await db.select().from(schema.issue).where(eq(schema.issue.id, a.id));
    expect(cleared?.description).toBeNull();
    const actions = await db
      .select()
      .from(schema.syncAction)
      .where(and(eq(schema.syncAction.modelId, a.id), eq(schema.syncAction.action, "U")))
      .orderBy(asc(schema.syncAction.syncId));
    expect(actions.map((x) => (x.data as { description: string | null }).description)).toEqual([
      "**new**",
      null,
    ]);
  });
});
