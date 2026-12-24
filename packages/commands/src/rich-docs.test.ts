import { createDb, runMigrations, schema } from "@clyra/db";
import { newId } from "@clyra/domain";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  applyDescriptionSnapshot,
  createIssue,
  createTeam,
  createWorkspace,
  deleteIssue,
  loadRichDoc,
  richDocAccess,
  saveRichDoc,
  seedRichDoc,
} from "./index.ts";

const url = process.env.DATABASE_URL ?? "";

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
    await db.insert(schema.user).values({ id, name, email: `${name}.${tag}@example.com` });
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
    expect(await richDocAccess(db, owner, a.id)).toEqual({ workspaceId: ws, canWrite: true });
    expect(await richDocAccess(db, outsider, a.id)).toBeNull();
    expect(await richDocAccess(db, owner, newId())).toBeNull();
    await deleteIssue(ctx(), ws, a.id);
    expect(await richDocAccess(db, owner, a.id)).toBeNull();
  });

  it("keeps the first seed when two servers seed the same document", async () => {
    const name = `issue:${newId()}:description`;
    const first = await seedRichDoc(db, { name, workspaceId: ws, state: Uint8Array.of(1, 2) });
    const second = await seedRichDoc(db, { name, workspaceId: ws, state: Uint8Array.of(3) });
    expect([...first]).toEqual([1, 2]);
    expect([...second]).toEqual([1, 2]);
  });

  it("saves state and emits richdoc.saved in the same transaction", async () => {
    const a = await issue();
    const name = `issue:${a.id}:description`;
    await saveRichDoc(ctx(), { name, workspaceId: ws, issueId: a.id, state: Uint8Array.of(7) });
    await saveRichDoc(ctx(), { name, workspaceId: ws, issueId: a.id, state: Uint8Array.of(8) });
    expect([...((await loadRichDoc(db, name)) ?? [])]).toEqual([8]);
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
      .where(and(eq(schema.syncAction.modelId, a.id), eq(schema.syncAction.action, "U")));
    expect(actions.map((x) => (x.data as { description: string | null }).description)).toEqual([
      "**new**",
      null,
    ]);
  });
});
