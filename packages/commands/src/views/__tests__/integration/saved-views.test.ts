import { createDb, runMigrations, schema } from "@clyra/db";
import { EMPTY_VIEW_FILTER, newId } from "@clyra/domain";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createFavorite,
  createView,
  deleteView,
  duplicateView,
  moveView,
  restoreView,
  setViewOwner,
  subscribeView,
  unsubscribeView,
  updateView,
} from "../../../index.ts";
import { aWorld, outcome, type Person, type World } from "../../../testing/index.ts";

const url = process.env.DATABASE_URL ?? "";

type Scope = "personal" | "team" | "workspace";

describe.skipIf(!url)("Saved views", () => {
  const { db, pool } = createDb(url || "postgres://unused");
  let world: World;
  let ws = "";
  let member: Person;
  let otherMember: Person;
  let guest: Person;
  let engId = "";
  let privateTeamId = "";

  const assignedToMe = {
    kind: "group",
    combinator: "and",
    children: [{ kind: "set", field: "assignee", op: "is", values: ["me"] }],
  };
  /** An issue view "assigned to me" in the given scope. */
  const aView = (scope: Scope, teamId: string | null = null) => ({
    id: newId(),
    kind: "issue" as const,
    name: `${scope} view`,
    filter: assignedToMe,
    scope,
    teamId,
  });
  const create = (by: Person, input: Parameters<typeof createView>[2]) =>
    createView(by.as, ws, input);
  const rename = (by: Person, viewId: string, name = "x") =>
    updateView(by.as, ws, viewId, { name });
  /** What a step synced, as `model:action:groups`. */
  const syncedSince = async (head: number) =>
    (await world.syncedSince(head)).map(
      (a) => `${a.model}:${a.action}:${[...a.syncGroups].join(",")}`,
    );

  beforeAll(async () => {
    await runMigrations(url);
    world = await aWorld(db, "Views");
    ws = world.workspaceId;
    member = await world.aPerson("Member");
    otherMember = await world.aPerson("Other");
    guest = await world.aPerson("Guest", "guest");
    engId = (await world.aTeam("Engineering", "ENG")).id;
    // A private team only the owner belongs to
    privateTeamId = (await world.aTeam("Secret", "SEC")).id;
    await db.update(schema.team).set({ private: true }).where(eq(schema.team.id, privateTeamId));
  });
  afterAll(() => pool.end());

  describe("creating a view", () => {
    it("makes the creator the owner of a new view", async () => {
      const view = await create(member, aView("personal"));
      expect(view).toMatchObject({
        ownerId: member.id,
        creatorId: member.id,
        scope: "personal",
        filter: assignedToMe,
      });
    });

    it("syncs a personal view to its owner, a team view to the team and a workspace view to members", async () => {
      const head = await world.syncHead();
      await create(member, aView("personal"));
      const team = await create(member, aView("team", engId));
      await create(member, aView("workspace"));
      expect(team.teamId).toBe(engId);
      expect(await syncedSince(head)).toEqual([
        `view:I:user:${member.id}`,
        `view:I:team:${engId}`,
        `view:I:wsm:${ws}`,
      ]);
    });

    it("refuses a filter on fields the view's kind doesn't have", async () => {
      // An "assignee" filter on a project view
      await expect(create(member, { ...aView("personal"), kind: "project" })).rejects.toMatchObject(
        { code: "validation", field: "filter" },
      );
    });

    it("refuses a filter edit that doesn't fit the view's kind", async () => {
      const view = await create(member, aView("personal"));
      const healthFilter = {
        kind: "group",
        combinator: "and",
        children: [{ kind: "set", field: "health", op: "is", values: ["x"] }],
      };
      expect(await outcome(updateView(member.as, ws, view.id, { filter: healthFilter }))).toBe(
        "validation",
      );
    });

    it("saves a new name, filter and display together", async () => {
      const view = await create(member, aView("personal"));
      const edited = await updateView(member.as, ws, view.id, {
        name: "Renamed",
        filter: EMPTY_VIEW_FILTER,
        display: { layout: "board" },
      });
      expect(edited).toMatchObject({ name: "Renamed", display: { layout: "board" } });
    });
  });

  describe("who sees a view", () => {
    it("hides a personal view from other members, admins included", async () => {
      const mine = await create(member, aView("personal"));
      expect(await outcome(rename(otherMember, mine.id))).toBe("not_found");
      expect(await outcome(rename(world.owner, mine.id))).toBe("not_found");
    });

    it("refuses to copy someone else's personal view", async () => {
      const mine = await create(member, aView("personal"));
      expect(await outcome(duplicateView(otherMember.as, ws, mine.id, { id: newId() }))).toBe(
        "not_found",
      );
    });

    it("lets a guest make personal views only", async () => {
      expect(await outcome(create(guest, aView("workspace")))).toBe("forbidden");
      expect(await outcome(create(guest, aView("team", engId)))).toBe("forbidden");
      expect(await outcome(create(guest, aView("personal")))).toBe("ok");
    });

    it("hides workspace views from guests", async () => {
      const shared = await create(member, aView("workspace"));
      expect(await outcome(rename(guest, shared.id))).toBe("not_found");
    });

    it("treats a private team outside the member's reach as missing", async () => {
      expect(await outcome(create(member, aView("team", privateTeamId)))).toBe("not_found");
      const hidden = await create(world.owner, aView("team", privateTeamId));
      expect(await outcome(deleteView(member.as, ws, hidden.id))).toBe("not_found");
    });
  });

  describe("editing shared views", () => {
    it("lets the view's owner and admins edit it, not other members", async () => {
      const shared = await create(member, aView("workspace"));
      expect(await outcome(rename(otherMember, shared.id))).toBe("forbidden");
      expect(await outcome(rename(world.owner, shared.id, "By admin"))).toBe("ok");
    });

    it("gives any member a personal copy of a shared view", async () => {
      const shared = await create(member, aView("workspace"));
      await rename(world.owner, shared.id, "By admin");
      const copy = await duplicateView(otherMember.as, ws, shared.id, { id: newId() });
      expect(copy).toMatchObject({
        scope: "personal",
        ownerId: otherMember.id,
        name: "By admin (copy)",
      });
    });

    it("hands a shared view to another member, who can then edit it", async () => {
      const shared = await create(member, aView("workspace"));
      const handed = await setViewOwner(member.as, ws, shared.id, { ownerId: otherMember.id });
      expect(handed.ownerId).toBe(otherMember.id);
      expect(await outcome(rename(otherMember, shared.id, "Mine now"))).toBe("ok");
    });

    it("refuses a guest as the owner of a shared view", async () => {
      const shared = await create(member, aView("workspace"));
      expect(await outcome(setViewOwner(member.as, ws, shared.id, { ownerId: guest.id }))).toBe(
        "validation",
      );
    });
  });

  describe("moving a view", () => {
    it("moves a personal view to a team, keeping its owner and re-syncing it there", async () => {
      const view = await create(member, aView("personal"));
      const head = await world.syncHead();
      const moved = await moveView(member.as, ws, view.id, { scope: "team", teamId: engId });
      expect(moved).toMatchObject({ scope: "team", teamId: engId, ownerId: member.id });
      expect(await syncedSince(head)).toEqual([`view:D:user:${member.id}`, `view:I:team:${engId}`]);
    });

    it("makes a view moved to personal belong to whoever moved it", async () => {
      // Given a team view made by a member
      const view = await create(member, aView("team", engId));
      const head = await world.syncHead();
      // When an admin moves it to personal
      const moved = await moveView(world.owner.as, ws, view.id, { scope: "personal" });
      // Then it is the admin's, and the member no longer sees it
      expect(moved).toMatchObject({ scope: "personal", ownerId: world.owner.id, teamId: null });
      expect(await syncedSince(head)).toEqual([
        `view:D:team:${engId}`,
        `view:I:user:${world.owner.id}`,
      ]);
      expect(await outcome(moveView(member.as, ws, view.id, { scope: "workspace" }))).toBe(
        "not_found",
      );
    });
  });

  describe("deleting a view", () => {
    it("removes a deleted view until it is restored", async () => {
      const view = await create(member, aView("workspace"));
      const head = await world.syncHead();
      await deleteView(member.as, ws, view.id);
      expect(await outcome(rename(member, view.id))).toBe("not_found");
      const back = await restoreView(member.as, ws, view.id);
      expect(back.deletedAt).toBeNull();
      expect(await syncedSince(head)).toEqual([`view:D:wsm:${ws}`, `view:I:wsm:${ws}`]);
    });
  });

  describe("team tabs", () => {
    it("refuses a personal view as a team tab", async () => {
      await expect(
        create(member, { ...aView("personal"), contextual: true }),
      ).rejects.toMatchObject({ code: "validation", field: "contextual" });
    });

    it("stops being a team tab when moved off the team", async () => {
      const tab = await create(member, { ...aView("team", engId), contextual: true });
      expect(tab.contextual).toBe(true);
      const moved = await moveView(member.as, ws, tab.id, { scope: "workspace" });
      expect(moved.contextual).toBe(false);
    });
  });

  describe("following a view", () => {
    const follow = (by: Person, viewId: string, onDone = true) =>
      subscribeView(by.as, ws, viewId, { id: newId(), onAdded: true, onDone });

    it("keeps one subscription per person, updating it when they follow again", async () => {
      const view = await create(member, aView("workspace"));
      const head = await world.syncHead();
      const first = await follow(otherMember, view.id, false);
      const again = await follow(otherMember, view.id, true);
      await unsubscribeView(otherMember.as, ws, { viewId: view.id });
      expect(again).toMatchObject({ id: first.id, onDone: true });
      // Only the follower's replicas hear about it
      expect(await syncedSince(head)).toEqual([
        `view_subscription:I:user:${otherMember.id}`,
        `view_subscription:U:user:${otherMember.id}`,
        `view_subscription:D:user:${otherMember.id}`,
      ]);
    });

    it("refuses to let a guest follow a view they can't see", async () => {
      const view = await create(member, aView("workspace"));
      expect(await outcome(follow(guest, view.id))).toBe("not_found");
    });

    it("follows issue views only", async () => {
      const projects = await create(member, {
        ...aView("workspace"),
        kind: "project",
        filter: EMPTY_VIEW_FILTER,
      });
      expect(await outcome(follow(member, projects.id))).toBe("validation");
    });
  });

  describe("starring a view", () => {
    const star = (by: Person, viewId: string) =>
      createFavorite(by.as, ws, { id: newId(), target: { kind: "view", viewId } });

    it("stars a shared view once per person", async () => {
      const shared = await create(member, aView("workspace"));
      expect(await star(otherMember, shared.id)).toMatchObject({
        kind: "view",
        viewId: shared.id,
      });
      expect(await outcome(star(otherMember, shared.id))).toBe("conflict");
    });

    it("refuses to star a view the person can't see", async () => {
      const shared = await create(member, aView("workspace"));
      const personal = await create(member, aView("personal"));
      expect(await outcome(star(otherMember, personal.id))).toBe("not_found");
      expect(await outcome(star(guest, shared.id))).toBe("not_found");
    });
  });
});
