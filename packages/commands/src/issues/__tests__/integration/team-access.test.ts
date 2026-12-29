import { createDb, runMigrations, schema } from "@clyra/db";
import { newId } from "@clyra/domain";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  addTeamMember,
  createTeam,
  createWorkflowState,
  createWorkspace,
  loadActor,
  syncGroupsFor,
  updateTeam,
} from "../../../index.ts";
import { aWorld, outcome, type World } from "../../../testing/index.ts";

const url = process.env.DATABASE_URL ?? "";

describe.skipIf(!url)("Teams: who sees a team's issues and who manages it", () => {
  const { db, pool } = createDb(url || "postgres://unused");
  let world: World;
  let eng = "";
  let ops = "";

  const addToTeam = (teamId: string, principalId: string) =>
    addTeamMember(world.owner.as, world.workspaceId, teamId, { principalId });
  /** A guest who was added to Engineering. */
  const anEngineeringGuest = async () => {
    const guest = await world.aPerson("Guest", "guest");
    await addToTeam(eng, guest.id);
    return guest;
  };

  beforeAll(async () => {
    await runMigrations(url);
    world = await aWorld(db, "Team access");
    eng = (await world.aTeam("Engineering", "ENG")).id;
    ops = (await world.aTeam("Operations", "OPS")).id;
  });
  afterAll(() => pool.end());

  describe("guests", () => {
    it("sees no team until added to one", async () => {
      const guest = await world.aPerson("Guest", "guest");
      const actor = await loadActor(db, world.workspaceId, guest.id);
      expect(actor.teamIds.size).toBe(0);
    });

    it("can't create issues in a team they're not on", async () => {
      const guest = await world.aPerson("Guest", "guest");
      expect(await outcome(world.anIssue(eng, {}, guest))).toBe("not_found");
    });

    it("sees only the teams they were added to, and syncs only those", async () => {
      const guest = await anEngineeringGuest();
      const actor = await loadActor(db, world.workspaceId, guest.id);
      expect([...actor.teamIds]).toEqual([eng]);
      expect(syncGroupsFor(actor)).toContain(`team:${eng}`);
      expect(syncGroupsFor(actor)).not.toContain(`team:${ops}`);
    });

    it("creates issues in a team they're on", async () => {
      const guest = await anEngineeringGuest();
      const made = await world.anIssue(eng, { title: "From guest" }, guest);
      expect(made.creatorId).toBe(guest.id);
    });

    it("can't add people to a team they're on", async () => {
      const guest = await anEngineeringGuest();
      const another = await world.aPerson("Other guest", "guest");
      expect(
        await outcome(addTeamMember(guest.as, world.workspaceId, eng, { principalId: another.id })),
      ).toBe("forbidden");
    });

    it("can't rename a team they're on", async () => {
      const guest = await anEngineeringGuest();
      expect(
        await outcome(updateTeam(guest.as, world.workspaceId, eng, { name: "Guest rename" })),
      ).toBe("forbidden");
    });
  });

  describe("private teams", () => {
    it("are hidden from members who aren't on them, while public teams stay visible", async () => {
      // Given a private team the member isn't on
      const secret = (await world.aTeam("Secret", "SEC")).id;
      await db.update(schema.team).set({ private: true }).where(eq(schema.team.id, secret));
      const member = await world.aPerson("Member", "member");
      // Then the member sees the public team but not the private one
      const actor = await loadActor(db, world.workspaceId, member.id);
      expect(actor.teamIds.has(eng)).toBe(true);
      expect(actor.teamIds.has(secret)).toBe(false);
    });
  });

  describe("other workspaces' teams", () => {
    // The owner also owns a second workspace; its team id must not work through the first one.
    let foreignWorkspaceId = "";
    let foreignTeamId = "";

    beforeAll(async () => {
      const other = await createWorkspace(world.owner.as, {
        name: "Other",
        urlKey: `oth-${world.tag}`,
        logoUrl: null,
      });
      foreignWorkspaceId = other?.id ?? "";
      foreignTeamId = (
        await createTeam(world.owner.as, foreignWorkspaceId, { name: "Foreign", key: "FOR" })
      ).id;
    });

    it("can't be joined through this workspace, even by its admin", async () => {
      const mate = await world.aPerson("Mate", "member");
      expect(
        await outcome(
          addTeamMember(world.owner.as, world.workspaceId, foreignTeamId, {
            principalId: mate.id,
          }),
        ),
      ).toBe("not_found");
      const rows = await db
        .select()
        .from(schema.teamMember)
        .where(eq(schema.teamMember.teamId, foreignTeamId));
      expect(rows.every((r) => r.workspaceId === foreignWorkspaceId)).toBe(true);
    });

    it("can't get statuses added through this workspace", async () => {
      expect(
        await outcome(
          createWorkflowState(world.owner.as, world.workspaceId, {
            id: newId(),
            teamId: foreignTeamId,
            name: "Sneaky",
            type: "started",
            color: "#888888",
          }),
        ),
      ).toBe("not_found");
      const sneaky = await db
        .select()
        .from(schema.workflowState)
        .where(
          and(
            eq(schema.workflowState.teamId, foreignTeamId),
            eq(schema.workflowState.name, "Sneaky"),
          ),
        );
      expect(sneaky).toHaveLength(0);
    });

    it("can't be renamed through this workspace", async () => {
      expect(
        await outcome(
          updateTeam(world.owner.as, world.workspaceId, foreignTeamId, { name: "Renamed" }),
        ),
      ).toBe("not_found");
    });
  });
});
