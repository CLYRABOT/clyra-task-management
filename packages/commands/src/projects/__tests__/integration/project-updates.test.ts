import { createDb, runMigrations, schema } from "@clyra/db";
import { newId } from "@clyra/domain";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createProjectUpdate,
  createProjectUpdateReaction,
  deleteProjectUpdate,
  deleteProjectUpdateReaction,
  updateProject,
  updateProjectUpdate,
} from "../../../index.ts";
import { outcome, type Person } from "../../../testing/index.ts";
import { aPlanningWorld, doc, type PlanningWorld } from "./project-world.ts";

const url = process.env.DATABASE_URL ?? "";

describe.skipIf(!url)("Projects: status updates and reactions", () => {
  const { db, pool } = createDb(url || "postgres://unused");
  let w: PlanningWorld;

  beforeAll(async () => {
    await runMigrations(url);
    w = await aPlanningWorld(db);
  });
  afterAll(() => pool.end());

  /** An "on track" update posted by `by` on an Engineering project. */
  const anUpdate = async (
    by: Person,
    over: Partial<Parameters<typeof createProjectUpdate>[2]> = {},
    projectId?: string,
  ) =>
    createProjectUpdate(by.as, w.ws, {
      id: newId(),
      projectId: projectId ?? (await w.aProject()).id,
      health: "on_track",
      body: doc("All good"),
      ...over,
    });

  const aReaction = (by: Person, updateId: string) =>
    createProjectUpdateReaction(by.as, w.ws, { id: newId(), updateId, emoji: "🎉" });

  describe("posting and editing", () => {
    it("lets members post an update, synced to the project's teams", async () => {
      const project = await w.aProject();
      const head = await w.world.syncHead();
      const update = await anUpdate(w.member, {}, project.id);
      expect(update).toMatchObject({ health: "on_track", userId: w.member.id, editedAt: null });
      expect(await w.syncedSummary(head)).toEqual([`project_update:I:team:${w.eng}`]);
    });

    it("refuses guests", async () => {
      expect(await outcome(anUpdate(w.guest))).toBe("forbidden");
    });

    it("hides the project from outsiders", async () => {
      const project = await w.aProject();
      expect(await outcome(anUpdate(w.outsider, {}, project.id))).toBe("not_found");
    });

    it("refuses an empty body", async () => {
      await expect(
        anUpdate(w.member, { body: { type: "doc", content: [] } }),
      ).rejects.toMatchObject({ field: "body" });
    });

    it("refuses an update id that is already used", async () => {
      const update = await anUpdate(w.member);
      expect(await outcome(anUpdate(w.member, { id: update.id }, update.projectId))).toBe(
        "conflict",
      );
    });

    it("lets the author change it, and marks it edited", async () => {
      const update = await anUpdate(w.member);
      const edited = await updateProjectUpdate(w.member.as, w.ws, update.id, { health: "at_risk" });
      expect(edited.health).toBe("at_risk");
      expect(edited.editedAt).not.toBeNull();
    });

    it("lets no one but the author change it, not even an admin", async () => {
      const update = await anUpdate(w.member);
      const change = updateProjectUpdate(w.owner.as, w.ws, update.id, { health: "off_track" });
      expect(await outcome(change)).toBe("forbidden");
    });
  });

  describe("reactions", () => {
    it("lets guests react", async () => {
      const update = await anUpdate(w.member);
      expect(await outcome(aReaction(w.guest, update.id))).toBe("ok");
    });

    it("allows one reaction per person per emoji", async () => {
      const update = await anUpdate(w.member);
      await aReaction(w.guest, update.id);
      expect(await outcome(aReaction(w.guest, update.id))).toBe("conflict");
    });

    it("lets only the person who reacted take it back", async () => {
      const update = await anUpdate(w.member);
      const reaction = await aReaction(w.guest, update.id);
      expect(await outcome(deleteProjectUpdateReaction(w.member.as, w.ws, reaction.id))).toBe(
        "not_found",
      );
    });
  });

  it("sends a team that gains the project its updates and their reactions", async () => {
    // Given an Engineering project with an update and a reaction
    const update = await anUpdate(w.member);
    await aReaction(w.guest, update.id);
    // When the project is shared with Operations too
    const head = await w.world.syncHead();
    await updateProject(w.owner.as, w.ws, update.projectId, { teamIds: [w.eng, w.ops] });
    // Then both teams receive all of it
    const both = [`team:${w.eng}`, `team:${w.ops}`].sort().join(",");
    expect(await w.syncedSummary(head)).toEqual([
      `project:I:${both}`,
      `project_update:I:${both}`,
      `project_update_reaction:I:${both}`,
    ]);
  });

  describe("deleting", () => {
    it("refuses guests", async () => {
      const update = await anUpdate(w.member);
      expect(await outcome(deleteProjectUpdate(w.guest.as, w.ws, update.id))).toBe("forbidden");
    });

    it("lets an admin delete an update together with its reactions", async () => {
      // Given an update with a reaction
      const update = await anUpdate(w.member);
      await aReaction(w.guest, update.id);
      // When the owner deletes it
      const head = await w.world.syncHead();
      await deleteProjectUpdate(w.owner.as, w.ws, update.id);
      // Then clients drop the reaction and the update, and no reaction row is left
      expect(await w.syncedKinds(head)).toEqual(["project_update_reaction:D", "project_update:D"]);
      const left = await db
        .select()
        .from(schema.projectUpdateReaction)
        .where(eq(schema.projectUpdateReaction.updateId, update.id));
      expect(left).toEqual([]);
    });
  });
});
