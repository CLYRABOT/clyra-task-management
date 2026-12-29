import { createDb, runMigrations } from "@clyra/db";
import { newId } from "@clyra/domain";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { aWorld, outcome, type Person, type World } from "../../../testing/index.ts";
import {
  createInitiative,
  createInitiativeUpdate,
  createInitiativeUpdateReaction,
  deleteInitiative,
  deleteInitiativeUpdate,
  deleteInitiativeUpdateReaction,
  updateInitiativeUpdate,
} from "../../index.ts";

const url = process.env.DATABASE_URL ?? "";

type Health = "on_track" | "at_risk" | "off_track";

describe.skipIf(!url)("Initiatives: status updates and reactions", () => {
  const { db, pool } = createDb(url || "postgres://unused");
  let world: World;
  let ws = "";
  let owner: Person;
  let member: Person;
  let guest: Person;

  const onTrackSoFar = {
    type: "doc" as const,
    content: [{ type: "paragraph", content: [{ type: "text", text: "On track so far" }] }],
  };
  const anInitiative = () =>
    createInitiative(owner.as, ws, { id: newId(), name: `Goal ${newId().slice(-10)}` });
  /** A status update posted by `by` (a member unless given). */
  const postUpdate = (
    initiativeId: string,
    health: Health = "on_track",
    by = member,
    body: Parameters<typeof createInitiativeUpdate>[2]["body"] = onTrackSoFar,
  ) => createInitiativeUpdate(by.as, ws, { id: newId(), initiativeId, health, body });
  const react = (by: Person, updateId: string, emoji = "🎉") =>
    createInitiativeUpdateReaction(by.as, ws, { id: newId(), updateId, emoji });
  /**
   * What a step synced, as `model:action:groups`. Notifications are left out: a running worker
   * (`pnpm dev`) writes them from the outbox at any moment.
   */
  const syncedSince = async (head: number) =>
    (await world.syncedSince(head))
      .filter((a) => a.model !== "notification")
      .map((a) => `${a.model}:${a.action}:${[...a.syncGroups].join(",")}`);

  beforeAll(async () => {
    await runMigrations(url);
    world = await aWorld(db, "Goal updates");
    ws = world.workspaceId;
    owner = world.owner;
    member = await world.aPerson("Member");
    guest = await world.aPerson("Guest", "guest");
  });
  afterAll(() => pool.end());

  describe("posting an update", () => {
    it("lets a member post an update with its health, synced to members", async () => {
      const goal = await anInitiative();
      const head = await world.syncHead();
      const update = await postUpdate(goal.id, "at_risk");
      expect(update.health).toBe("at_risk");
      expect(await syncedSince(head)).toEqual([`initiative_update:I:wsm:${ws}`]);
    });

    it("refuses guests", async () => {
      const goal = await anInitiative();
      expect(await outcome(postUpdate(goal.id, "on_track", guest))).toBe("forbidden");
    });

    it("refuses an empty update", async () => {
      const goal = await anInitiative();
      const empty = { type: "doc" as const, content: [{ type: "paragraph" }] };
      await expect(postUpdate(goal.id, "on_track", member, empty)).rejects.toMatchObject({
        code: "validation",
        field: "body",
      });
    });
  });

  describe("editing an update", () => {
    it("lets only its author edit it, not even an admin", async () => {
      const goal = await anInitiative();
      const update = await postUpdate(goal.id, "at_risk");
      expect(
        await outcome(updateInitiativeUpdate(owner.as, ws, update.id, { health: "on_track" })),
      ).toBe("forbidden");
    });

    it("marks the author's edit as edited", async () => {
      const goal = await anInitiative();
      const update = await postUpdate(goal.id, "at_risk");
      const edited = await updateInitiativeUpdate(member.as, ws, update.id, {
        health: "off_track",
      });
      expect(edited.health).toBe("off_track");
      expect(edited.editedAt).not.toBeNull();
    });
  });

  describe("reactions", () => {
    it("takes one reaction per emoji from each person", async () => {
      const goal = await anInitiative();
      const update = await postUpdate(goal.id);
      expect(await outcome(react(owner, update.id, "🎉"))).toBe("ok");
      expect(await outcome(react(owner, update.id, "🎉"))).toBe("conflict");
    });

    it("lets only the person who reacted take the reaction back", async () => {
      const goal = await anInitiative();
      const update = await postUpdate(goal.id);
      const reaction = await react(owner, update.id);
      expect(await outcome(deleteInitiativeUpdateReaction(member.as, ws, reaction.id))).toBe(
        "not_found",
      );
      expect(await outcome(deleteInitiativeUpdateReaction(owner.as, ws, reaction.id))).toBe("ok");
    });
  });

  describe("deleting updates", () => {
    it("lets an admin delete someone else's update, and its reactions go with it", async () => {
      // Given a member's update with a reaction
      const goal = await anInitiative();
      const update = await postUpdate(goal.id);
      await react(member, update.id, "👍");
      // When an admin deletes it
      const head = await world.syncHead();
      await deleteInitiativeUpdate(owner.as, ws, update.id);
      // Then replicas drop the reaction, then the update
      expect(await syncedSince(head)).toEqual([
        `initiative_update_reaction:D:wsm:${ws}`,
        `initiative_update:D:wsm:${ws}`,
      ]);
    });

    it("removes an initiative's updates when the initiative is deleted", async () => {
      const goal = await anInitiative();
      const update = await postUpdate(goal.id);
      const head = await world.syncHead();
      await deleteInitiative(owner.as, ws, goal.id);
      expect(await syncedSince(head)).toContain(`initiative_update:D:wsm:${ws}`);
      expect(
        await outcome(updateInitiativeUpdate(member.as, ws, update.id, { health: "at_risk" })),
      ).toBe("not_found");
    });
  });
});
