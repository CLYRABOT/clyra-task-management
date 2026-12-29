import { createDb, runMigrations, schema } from "@clyra/db";
import { type CreateFavoriteInput, newId } from "@clyra/domain";
import { and, asc, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createFavorite,
  createFavoriteFolder,
  createInitiative,
  deleteFavorite,
  deleteFavoriteFolder,
  moveFavorite,
  updateFavoriteFolder,
} from "../../../index.ts";
import { aWorld, outcome, type Person, type World } from "../../../testing/index.ts";

const url = process.env.DATABASE_URL ?? "";

describe.skipIf(!url)("Favorites: starring things in the sidebar", () => {
  const { db, pool } = createDb(url || "postgres://unused");
  let world: World;
  let guest: Person;
  let eng = "";
  let secret = "";

  type Target = CreateFavoriteInput["target"];
  const star = (by: Person, target: Target, folderId?: string) =>
    createFavorite(by.as, world.workspaceId, {
      id: newId(),
      target,
      ...(folderId && { folderId }),
    });
  const aFolder = (by: Person, name: string) =>
    createFavoriteFolder(by.as, world.workspaceId, { id: newId(), name });
  const favoritesOf = (who: Person) =>
    db
      .select()
      .from(schema.favorite)
      .where(
        and(eq(schema.favorite.workspaceId, world.workspaceId), eq(schema.favorite.userId, who.id)),
      )
      .orderBy(asc(schema.favorite.sortOrder));
  const syncedSummary = async (head: number) =>
    (await world.syncedSince(head)).map(
      (a) => `${a.model}:${a.action}:${[...a.syncGroups].join(",")}`,
    );

  beforeAll(async () => {
    await runMigrations(url);
    world = await aWorld(db, "Favs");
    guest = await world.aPerson("Guest", "guest");
    eng = (await world.aTeam("Engineering", "ENG")).id;
    // A private team nobody but the owner is in
    secret = (await world.aTeam("Secret", "SEC")).id;
    await db.update(schema.team).set({ private: true }).where(eq(schema.team.id, secret));
  });
  afterAll(() => pool.end());

  describe("starring", () => {
    it("stars an issue at the top level, for the person who starred it", async () => {
      const member = await world.aPerson("Member");
      const issue = await world.anIssue(eng);
      const fav = await star(member, { kind: "issue", issueId: issue.id });
      expect(fav).toMatchObject({
        kind: "issue",
        issueId: issue.id,
        userId: member.id,
        folderId: null,
      });
    });

    it("syncs a new favorite only to its owner", async () => {
      const member = await world.aPerson("Member");
      const issue = await world.anIssue(eng);
      const head = await world.syncHead();
      await star(member, { kind: "issue", issueId: issue.id });
      expect(await syncedSummary(head)).toEqual([`favorite:I:user:${member.id}`]);
    });

    it("refuses starring the same issue twice", async () => {
      const member = await world.aPerson("Member");
      const issue = await world.anIssue(eng);
      await star(member, { kind: "issue", issueId: issue.id });
      expect(await outcome(star(member, { kind: "issue", issueId: issue.id }))).toBe("conflict");
    });

    it("refuses starring the same page twice", async () => {
      const member = await world.aPerson("Member");
      await star(member, { kind: "page", view: "my_issues" });
      expect(await outcome(star(member, { kind: "page", view: "my_issues" }))).toBe("conflict");
    });

    it("allows starring several views of the same team", async () => {
      const member = await world.aPerson("Member");
      expect(await outcome(star(member, { kind: "team_issues", teamId: eng, view: "all" }))).toBe(
        "ok",
      );
      expect(
        await outcome(star(member, { kind: "team_issues", teamId: eng, view: "backlog" })),
      ).toBe("ok");
    });
  });

  describe("what can be starred", () => {
    it("treats an issue of a private team the member isn't in as missing", async () => {
      const member = await world.aPerson("Member");
      const hidden = await world.anIssue(secret);
      expect(await outcome(star(member, { kind: "issue", issueId: hidden.id }))).toBe("not_found");
    });

    it("treats a private team's issue view as missing to someone outside it", async () => {
      const member = await world.aPerson("Member");
      expect(
        await outcome(star(member, { kind: "team_issues", teamId: secret, view: "all" })),
      ).toBe("not_found");
    });

    it("treats an initiative as missing to a guest", async () => {
      const goal = await createInitiative(world.owner.as, world.workspaceId, {
        id: newId(),
        name: `Goal ${world.tag}`,
      });
      expect(await outcome(star(guest, { kind: "initiative", initiativeId: goal.id }))).toBe(
        "not_found",
      );
    });

    it("refuses a guest the initiatives page", async () => {
      expect(await outcome(star(guest, { kind: "page", view: "initiatives" }))).toBe("forbidden");
    });
  });

  describe("folders and order", () => {
    it("trims a folder's name", async () => {
      const member = await world.aPerson("Member");
      expect((await aFolder(member, "  Work  ")).name).toBe("Work");
    });

    it("orders folders and top-level favorites together: a new folder goes after them", async () => {
      const member = await world.aPerson("Member");
      const fav = await star(member, { kind: "page", view: "projects" });
      const folder = await aFolder(member, "Work");
      expect(folder.sortOrder).toBeGreaterThan(fav.sortOrder);
    });

    it("puts a favorite moved into a folder after what is already there", async () => {
      const member = await world.aPerson("Member");
      const folder = await aFolder(member, "Work");
      const inside = await star(
        member,
        { kind: "team_issues", teamId: eng, view: "active" },
        folder.id,
      );
      const loose = await star(member, { kind: "team_issues", teamId: eng, view: "all" });
      const moved = await moveFavorite(member.as, world.workspaceId, loose.id, {
        folderId: folder.id,
      });
      expect(moved.folderId).toBe(folder.id);
      expect(moved.sortOrder).toBeGreaterThan(inside.sortOrder);
    });

    it("renames a folder", async () => {
      const member = await world.aPerson("Member");
      const folder = await aFolder(member, "Work");
      const renamed = await updateFavoriteFolder(member.as, world.workspaceId, folder.id, {
        name: "Daily",
      });
      expect(renamed.name).toBe("Daily");
    });

    it("empties a deleted folder in place: its favorites move to the top level, in order", async () => {
      // Given a favorite, then a folder holding two more
      const member = await world.aPerson("Member");
      const first = await star(member, { kind: "page", view: "projects" });
      const folder = await aFolder(member, "Work");
      const second = await star(
        member,
        { kind: "team_issues", teamId: eng, view: "active" },
        folder.id,
      );
      const third = await star(member, { kind: "team_issues", teamId: eng, view: "all" });
      await moveFavorite(member.as, world.workspaceId, third.id, { folderId: folder.id });
      const head = await world.syncHead();
      // When the folder is deleted
      await deleteFavoriteFolder(member.as, world.workspaceId, folder.id);
      // Then its favorites stay, unfiled, and only the owner hears about it
      expect((await favoritesOf(member)).map((r) => [r.id, r.folderId])).toEqual([
        [first.id, null],
        [second.id, null],
        [third.id, null],
      ]);
      expect(await syncedSummary(head)).toEqual([
        `favorite:U:user:${member.id}`,
        `favorite:U:user:${member.id}`,
        `favorite_folder:D:user:${member.id}`,
      ]);
    });
  });

  describe("someone else's favorites", () => {
    it("treats another person's favorite and folder as missing", async () => {
      const owner = await world.aPerson("Owner of favorites");
      const other = await world.aPerson("Other");
      const folder = await aFolder(owner, "Work");
      const fav = await star(owner, { kind: "page", view: "projects" }, folder.id);
      expect(
        await outcome(moveFavorite(other.as, world.workspaceId, fav.id, { sortOrder: 0 })),
      ).toBe("not_found");
      expect(await outcome(deleteFavoriteFolder(other.as, world.workspaceId, folder.id))).toBe(
        "not_found",
      );
    });

    it("refuses filing a favorite into another person's folder", async () => {
      const owner = await world.aPerson("Owner of folder");
      const other = await world.aPerson("Other");
      const folder = await aFolder(owner, "Work");
      expect(await outcome(star(other, { kind: "page", view: "projects" }, folder.id))).toBe(
        "not_found",
      );
    });
  });

  describe("unstarring", () => {
    it("removes a favorite once; removing it again finds nothing", async () => {
      const member = await world.aPerson("Member");
      const fav = await star(member, { kind: "page", view: "projects" });
      await deleteFavorite(member.as, world.workspaceId, fav.id);
      expect(await favoritesOf(member)).toEqual([]);
      expect(await outcome(deleteFavorite(member.as, world.workspaceId, fav.id))).toBe("not_found");
    });
  });
});
