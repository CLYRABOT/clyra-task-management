import { createDb, runMigrations, schema } from "@clyra/db";
import { newId } from "@clyra/domain";
import { and, asc, eq, gt } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createFavorite,
  createFavoriteFolder,
  createInitiative,
  createIssue,
  createTeam,
  createWorkspace,
  deleteFavorite,
  deleteFavoriteFolder,
  moveFavorite,
  updateFavoriteFolder,
} from "../../../index.ts";

const url = process.env.DATABASE_URL ?? "";

describe.skipIf(!url)("favorites", () => {
  const { db, pool } = createDb(url || "postgres://unused");
  const tag = `${Date.now()}${Math.floor(Math.random() * 1e4)}`;
  let owner = "";
  let member = "";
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
  const issue = async (teamId: string) =>
    (
      await createIssue(as(owner), ws, {
        id: newId(),
        teamId,
        title: "Starred",
        description: null,
        stateId: null,
        assigneeId: null,
        priority: 0,
        estimate: null,
        labelIds: [],
        parentId: null,
        dueDate: null,
      })
    ).id;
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

  beforeAll(async () => {
    await runMigrations(url);
    owner = await makeUser("owner");
    member = await makeUser("member");
    guest = await makeUser("guest");
    ws =
      (await createWorkspace(as(owner), { name: "Favs", urlKey: `fav-${tag}`, logoUrl: null }))
        ?.id ?? "";
    eng = (await createTeam(as(owner), ws, { name: "Engineering", key: "ENG" })).id;
    secret = (await createTeam(as(owner), ws, { name: "Secret", key: "SEC" })).id;
    await db.update(schema.team).set({ private: true }).where(eq(schema.team.id, secret));
    await addMember(member, "member");
    await addMember(guest, "guest");
  });
  afterAll(() => pool.end());

  it("stars things the user can see, once, syncing only to their own group", async () => {
    const issueId = await issue(eng);
    const before = await head();
    const fav = await createFavorite(as(member), ws, {
      id: newId(),
      target: { kind: "issue", issueId },
    });
    expect(fav).toMatchObject({ kind: "issue", issueId, userId: member, folderId: null });
    expect(await actionsSince(before)).toEqual([`favorite:I:user:${member}`]);

    await expect(
      createFavorite(as(member), ws, { id: newId(), target: { kind: "issue", issueId } }),
    ).rejects.toMatchObject({ code: "conflict" });

    // Pages and team views are unique per view, too.
    const page = { kind: "page", view: "my_issues" } as const;
    await createFavorite(as(member), ws, { id: newId(), target: page });
    await expect(
      createFavorite(as(member), ws, { id: newId(), target: page }),
    ).rejects.toMatchObject({ code: "conflict" });
    await createFavorite(as(member), ws, {
      id: newId(),
      target: { kind: "team_issues", teamId: eng, view: "all" },
    });
    await createFavorite(as(member), ws, {
      id: newId(),
      target: { kind: "team_issues", teamId: eng, view: "backlog" },
    });
  });

  it("refuses targets the user can't see", async () => {
    const hidden = await issue(secret);
    await expect(
      createFavorite(as(member), ws, { id: newId(), target: { kind: "issue", issueId: hidden } }),
    ).rejects.toMatchObject({ code: "not_found" });
    await expect(
      createFavorite(as(member), ws, {
        id: newId(),
        target: { kind: "team_issues", teamId: secret, view: "all" },
      }),
    ).rejects.toMatchObject({ code: "not_found" });
    const goal = await createInitiative(as(owner), ws, { id: newId(), name: `Goal ${tag}` });
    await expect(
      createFavorite(as(guest), ws, {
        id: newId(),
        target: { kind: "initiative", initiativeId: goal.id },
      }),
    ).rejects.toMatchObject({ code: "not_found" });
    await expect(
      createFavorite(as(guest), ws, { id: newId(), target: { kind: "page", view: "initiatives" } }),
    ).rejects.toMatchObject({ code: "forbidden" });
  });

  it("orders, files into folders, and empties a deleted folder in place", async () => {
    const a = await createFavorite(as(owner), ws, {
      id: newId(),
      target: { kind: "page", view: "projects" },
    });
    const folder = await createFavoriteFolder(as(owner), ws, { id: newId(), name: "  Work  " });
    expect(folder.name).toBe("Work");
    // Top-level items share one order: the folder lands after the favorite.
    expect(folder.sortOrder).toBeGreaterThan(a.sortOrder);

    const b = await createFavorite(as(owner), ws, {
      id: newId(),
      target: { kind: "team_issues", teamId: eng, view: "active" },
      folderId: folder.id,
    });
    const c = await createFavorite(as(owner), ws, {
      id: newId(),
      target: { kind: "team_issues", teamId: eng, view: "all" },
    });
    const moved = await moveFavorite(as(owner), ws, c.id, { folderId: folder.id });
    expect(moved.folderId).toBe(folder.id);
    expect(moved.sortOrder).toBeGreaterThan(b.sortOrder);

    await updateFavoriteFolder(as(owner), ws, folder.id, { name: "Daily" });

    // Someone else's favorite or folder looks missing.
    await expect(moveFavorite(as(member), ws, b.id, { sortOrder: 0 })).rejects.toMatchObject({
      code: "not_found",
    });
    await expect(deleteFavoriteFolder(as(member), ws, folder.id)).rejects.toMatchObject({
      code: "not_found",
    });
    await expect(
      createFavorite(as(member), ws, {
        id: newId(),
        target: { kind: "page", view: "projects" },
        folderId: folder.id,
      }),
    ).rejects.toMatchObject({ code: "not_found" });

    const before = await head();
    await deleteFavoriteFolder(as(owner), ws, folder.id);
    expect(await actionsSince(before)).toEqual([
      `favorite:U:user:${owner}`,
      `favorite:U:user:${owner}`,
      `favorite_folder:D:user:${owner}`,
    ]);
    const rows = await db
      .select()
      .from(schema.favorite)
      .where(and(eq(schema.favorite.workspaceId, ws), eq(schema.favorite.userId, owner)))
      .orderBy(asc(schema.favorite.sortOrder));
    expect(rows.map((r) => [r.id, r.folderId])).toEqual([
      [a.id, null],
      [b.id, null],
      [c.id, null],
    ]);

    await deleteFavorite(as(owner), ws, b.id);
    await expect(deleteFavorite(as(owner), ws, b.id)).rejects.toMatchObject({
      code: "not_found",
    });
  });
});
