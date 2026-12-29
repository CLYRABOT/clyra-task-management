import { createDb, runMigrations, schema } from "@clyra/db";
import { EMPTY_VIEW_FILTER, newId } from "@clyra/domain";
import { and, asc, eq, gt } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createFavorite,
  createTeam,
  createView,
  createWorkspace,
  deleteView,
  duplicateView,
  moveView,
  restoreView,
  setViewOwner,
  subscribeView,
  unsubscribeView,
  updateView,
} from "../../../index.ts";

const url = process.env.DATABASE_URL ?? "";

describe.skipIf(!url)("views", () => {
  const { db, pool } = createDb(url || "postgres://unused");
  const tag = `${Date.now()}${Math.floor(Math.random() * 1e4)}`;
  let owner = "";
  let member = "";
  let other = "";
  let guest = "";
  let ws = "";
  let eng = "";
  let secret = "";
  const as = (principalId: string) => ({ db, principalId });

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
  const head = async () =>
    (await db.select().from(schema.workspace).where(eq(schema.workspace.id, ws)))[0]?.lastSyncId ??
    0;
  const actionsSince = async (since: number) =>
    (
      await db
        .select()
        .from(schema.syncAction)
        .where(and(eq(schema.syncAction.workspaceId, ws), gt(schema.syncAction.syncId, since)))
        .orderBy(asc(schema.syncAction.syncId))
    ).map((a) => `${a.model}:${a.action}:${[...a.syncGroups].join(",")}`);
  const myIssues = {
    kind: "group",
    combinator: "and",
    children: [{ kind: "set", field: "assignee", op: "is", values: ["me"] }],
  };
  const view = (scope: "personal" | "team" | "workspace", teamId: string | null = null) => ({
    id: newId(),
    kind: "issue" as const,
    name: `${scope} view`,
    filter: myIssues,
    scope,
    teamId,
  });

  beforeAll(async () => {
    await runMigrations(url);
    owner = await makeUser("owner");
    member = await makeUser("member");
    other = await makeUser("other");
    guest = await makeUser("guest");
    ws =
      (await createWorkspace(as(owner), { name: "Views", urlKey: `views-${tag}`, logoUrl: null }))
        ?.id ?? "";
    eng = (await createTeam(as(owner), ws, { name: "Engineering", key: "ENG" })).id;
    secret = (await createTeam(as(owner), ws, { name: "Secret", key: "SEC" })).id;
    await db.update(schema.team).set({ private: true }).where(eq(schema.team.id, secret));
    await addMember(member, "member");
    await addMember(other, "member");
    await addMember(guest, "guest");
  });
  afterAll(() => pool.end());

  it("syncs each scope to its own group", async () => {
    const before = await head();
    const p = await createView(as(member), ws, view("personal"));
    const t = await createView(as(member), ws, view("team", eng));
    const w = await createView(as(member), ws, view("workspace"));
    expect(p).toMatchObject({ ownerId: member, creatorId: member, scope: "personal" });
    expect(await actionsSince(before)).toEqual([
      `view:I:user:${member}`,
      `view:I:team:${eng}`,
      `view:I:wsm:${ws}`,
    ]);
    expect(t.teamId).toBe(eng);
    expect(w.filter).toEqual(myIssues);
  });

  it("checks the filter against the view's kind", async () => {
    await expect(
      createView(as(member), ws, {
        ...view("personal"),
        kind: "project",
      }),
    ).rejects.toMatchObject({ code: "validation", field: "filter" });
    const v = await createView(as(member), ws, view("personal"));
    await expect(
      updateView(as(member), ws, v.id, {
        filter: {
          kind: "group",
          combinator: "and",
          children: [{ kind: "set", field: "health", op: "is", values: ["x"] }],
        },
      }),
    ).rejects.toMatchObject({ code: "validation" });
    const ok = await updateView(as(member), ws, v.id, {
      name: "Renamed",
      filter: EMPTY_VIEW_FILTER,
      display: { layout: "board" },
    });
    expect(ok).toMatchObject({ name: "Renamed", display: { layout: "board" } });
  });

  it("keeps personal views private and guests to personal views", async () => {
    const mine = await createView(as(member), ws, view("personal"));
    await expect(updateView(as(other), ws, mine.id, { name: "x" })).rejects.toMatchObject({
      code: "not_found",
    });
    await expect(updateView(as(owner), ws, mine.id, { name: "x" })).rejects.toMatchObject({
      code: "not_found",
    });
    await expect(duplicateView(as(other), ws, mine.id, { id: newId() })).rejects.toMatchObject({
      code: "not_found",
    });
    await expect(createView(as(guest), ws, view("workspace"))).rejects.toMatchObject({
      code: "forbidden",
    });
    await expect(createView(as(guest), ws, view("team", eng))).rejects.toMatchObject({
      code: "forbidden",
    });
    await createView(as(guest), ws, view("personal"));
    const shared = await createView(as(member), ws, view("workspace"));
    await expect(updateView(as(guest), ws, shared.id, { name: "x" })).rejects.toMatchObject({
      code: "not_found",
    });
  });

  it("hides private teams' views", async () => {
    await expect(createView(as(member), ws, view("team", secret))).rejects.toMatchObject({
      code: "not_found",
    });
    const hidden = await createView(as(owner), ws, view("team", secret));
    await expect(deleteView(as(member), ws, hidden.id)).rejects.toMatchObject({
      code: "not_found",
    });
  });

  it("lets the owner and admins edit shared views, not other members", async () => {
    const w = await createView(as(member), ws, view("workspace"));
    await expect(updateView(as(other), ws, w.id, { name: "x" })).rejects.toMatchObject({
      code: "forbidden",
    });
    await updateView(as(owner), ws, w.id, { name: "By admin" });

    // A copy is yours and personal.
    const copy = await duplicateView(as(other), ws, w.id, { id: newId() });
    expect(copy).toMatchObject({ scope: "personal", ownerId: other, name: "By admin (copy)" });

    await expect(setViewOwner(as(member), ws, w.id, { ownerId: guest })).rejects.toMatchObject({
      code: "validation",
    });
    const handed = await setViewOwner(as(member), ws, w.id, { ownerId: other });
    expect(handed.ownerId).toBe(other);
    await updateView(as(other), ws, w.id, { name: "Mine now" });
  });

  it("moves a view between groups and makes personal views the mover's", async () => {
    const v = await createView(as(member), ws, view("personal"));
    let before = await head();
    const t = await moveView(as(member), ws, v.id, { scope: "team", teamId: eng });
    expect(t).toMatchObject({ scope: "team", teamId: eng, ownerId: member });
    expect(await actionsSince(before)).toEqual([`view:D:user:${member}`, `view:I:team:${eng}`]);

    before = await head();
    const p = await moveView(as(owner), ws, v.id, { scope: "personal" });
    expect(p).toMatchObject({ scope: "personal", ownerId: owner, teamId: null });
    expect(await actionsSince(before)).toEqual([`view:D:team:${eng}`, `view:I:user:${owner}`]);
    await expect(moveView(as(member), ws, v.id, { scope: "workspace" })).rejects.toMatchObject({
      code: "not_found",
    });
  });

  it("soft-deletes and restores", async () => {
    const v = await createView(as(member), ws, view("workspace"));
    const before = await head();
    await deleteView(as(member), ws, v.id);
    await expect(updateView(as(member), ws, v.id, { name: "x" })).rejects.toMatchObject({
      code: "not_found",
    });
    const back = await restoreView(as(member), ws, v.id);
    expect(back.deletedAt).toBeNull();
    expect(await actionsSince(before)).toEqual([`view:D:wsm:${ws}`, `view:I:wsm:${ws}`]);
  });

  it("follows issue views, once per user", async () => {
    const v = await createView(as(member), ws, view("workspace"));
    const before = await head();
    const s = await subscribeView(as(other), ws, v.id, {
      id: newId(),
      onAdded: true,
      onDone: false,
    });
    const again = await subscribeView(as(other), ws, v.id, {
      id: newId(),
      onAdded: true,
      onDone: true,
    });
    expect(again).toMatchObject({ id: s.id, onDone: true });
    await unsubscribeView(as(other), ws, { viewId: v.id });
    expect(await actionsSince(before)).toEqual([
      `view_subscription:I:user:${other}`,
      `view_subscription:U:user:${other}`,
      `view_subscription:D:user:${other}`,
    ]);
    await expect(
      subscribeView(as(guest), ws, v.id, { id: newId(), onAdded: true, onDone: true }),
    ).rejects.toMatchObject({ code: "not_found" });
    const projects = await createView(as(member), ws, {
      ...view("workspace"),
      kind: "project",
      filter: EMPTY_VIEW_FILTER,
    });
    await expect(
      subscribeView(as(member), ws, projects.id, { id: newId(), onAdded: true, onDone: true }),
    ).rejects.toMatchObject({ code: "validation" });
  });

  it("stars views the user can see", async () => {
    const shared = await createView(as(member), ws, view("workspace"));
    const mine = await createView(as(member), ws, view("personal"));
    const fav = await createFavorite(as(other), ws, {
      id: newId(),
      target: { kind: "view", viewId: shared.id },
    });
    expect(fav).toMatchObject({ kind: "view", viewId: shared.id });
    await expect(
      createFavorite(as(other), ws, { id: newId(), target: { kind: "view", viewId: shared.id } }),
    ).rejects.toMatchObject({ code: "conflict" });
    await expect(
      createFavorite(as(other), ws, { id: newId(), target: { kind: "view", viewId: mine.id } }),
    ).rejects.toMatchObject({ code: "not_found" });
    await expect(
      createFavorite(as(guest), ws, { id: newId(), target: { kind: "view", viewId: shared.id } }),
    ).rejects.toMatchObject({ code: "not_found" });
  });

  it("keeps team tabs on teams", async () => {
    await expect(
      createView(as(member), ws, { ...view("personal"), contextual: true }),
    ).rejects.toMatchObject({ code: "validation", field: "contextual" });
    const tab = await createView(as(member), ws, { ...view("team", eng), contextual: true });
    expect(tab.contextual).toBe(true);
    const moved = await moveView(as(member), ws, tab.id, { scope: "workspace" });
    expect(moved.contextual).toBe(false);
  });
});
