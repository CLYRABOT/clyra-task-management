import { createDb, runMigrations, schema } from "@clyra/db";
import { newId } from "@clyra/domain";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  CommandError,
  createProject,
  findIssueByIdentifier,
  setTeamVisibility,
  updateProject,
} from "../../../index.ts";
import { aWorld, outcome, type Person, type World } from "../../../testing/index.ts";

const url = process.env.DATABASE_URL ?? "";

describe.skipIf(!url)("Teams: making a team private", () => {
  const { db, pool } = createDb(url || "postgres://unused");
  let world: World;
  let ada: Person;
  let bob: Person;
  let keys = 0;

  /** A public team Ada created (Bob is not on it), with an issue assigned to Bob. */
  async function adasTeamWithBobsIssue() {
    const key = `V${++keys}`;
    const team = await world.aTeam("Vision", key, ada);
    const issue = await world.anIssue(team.id, { title: "Bob's task", assigneeId: bob.id }, ada);
    return { team, issue, identifier: `${key}-${issue.number}` };
  }
  const aPrivateTeamOfAda = async () => {
    const team = await world.aTeam("Hidden", `H${++keys}`, ada);
    await setTeamVisibility(ada.as, world.workspaceId, team.id, { private: true });
    return team;
  };
  const bobsSubscriptions = (issueId: string) =>
    db
      .select({ id: schema.subscription.id })
      .from(schema.subscription)
      .where(and(eq(schema.subscription.issueId, issueId), eq(schema.subscription.userId, bob.id)));

  beforeAll(async () => {
    await runMigrations(url);
    world = await aWorld(db, "Privacy");
    ada = await world.aPerson("Ada");
    bob = await world.aPerson("Bob");
  });
  afterAll(() => pool.end());

  it("refuses members who don't own the team", async () => {
    const { team } = await adasTeamWithBobsIssue();
    const hide = setTeamVisibility(bob.as, world.workspaceId, team.id, { private: true });
    expect(await outcome(hide)).toBe("forbidden");
  });

  describe("when an admin who isn't on the team makes it private", () => {
    let teamId = "";
    let issueId = "";
    let identifier = "";
    let subscribedBefore = 0;
    let result: Awaited<ReturnType<typeof setTeamVisibility>>;

    beforeAll(async () => {
      const given = await adasTeamWithBobsIssue();
      teamId = given.team.id;
      issueId = given.issue.id;
      identifier = given.identifier;
      subscribedBefore = (await bobsSubscriptions(issueId)).length;
      result = await setTeamVisibility(world.owner.as, world.workspaceId, teamId, {
        private: true,
      });
    });

    it("makes the team private and invite-only", () => {
      expect(result).toMatchObject({ private: true, joinPolicy: "invite" });
    });

    it("unassigns people who aren't on the team", async () => {
      const [row] = await db.select().from(schema.issue).where(eq(schema.issue.id, issueId));
      expect(row?.assigneeId).toBeNull();
    });

    it("records the unassignment in the issue's history", async () => {
      const history = await db
        .select()
        .from(schema.issueHistory)
        .where(eq(schema.issueHistory.issueId, issueId));
      expect(history.map((h) => h.changes)).toContainEqual({
        assigneeId: { from: bob.id, to: null },
      });
    });

    it("unsubscribes people who aren't on the team", async () => {
      expect(subscribedBefore).toBe(1);
      expect(await bobsSubscriptions(issueId)).toHaveLength(0);
    });

    it("hides its issues from people who aren't on the team", async () => {
      const open = findIssueByIdentifier(bob.as, world.workspaceId, identifier);
      expect(await outcome(open)).toBe("not_found");
    });

    it("makes the admin a team owner, so the team isn't closed to them", async () => {
      const [mine] = await db
        .select({ role: schema.teamMember.role })
        .from(schema.teamMember)
        .where(
          and(
            eq(schema.teamMember.teamId, teamId),
            eq(schema.teamMember.principalId, world.owner.id),
          ),
        );
      expect(mine?.role).toBe("owner");
    });
  });

  it("gives everyone access again when the team is made public", async () => {
    const { team, identifier } = await adasTeamWithBobsIssue();
    await setTeamVisibility(world.owner.as, world.workspaceId, team.id, { private: true });
    await setTeamVisibility(ada.as, world.workspaceId, team.id, { private: false });
    const open = findIssueByIdentifier(bob.as, world.workspaceId, identifier);
    expect(await outcome(open)).toBe("ok");
  });

  describe("assigning issues of a private team", () => {
    it("refuses assigning someone who isn't on the team", async () => {
      const team = await aPrivateTeamOfAda();
      const err = await world
        .anIssue(team.id, { title: "Private work", assigneeId: bob.id }, ada)
        .catch((e: unknown) => e);
      expect(err).toBeInstanceOf(CommandError);
      expect(err).toMatchObject({ code: "forbidden", field: "assigneeId" });
    });

    it("lets its members be assigned", async () => {
      const team = await aPrivateTeamOfAda();
      const create = world.anIssue(team.id, { title: "Private work", assigneeId: ada.id }, ada);
      expect(await outcome(create)).toBe("ok");
    });
  });

  describe("a project shared by a public and a private team", () => {
    let publicId = "";
    let privateId = "";
    const aSharedProject = () =>
      createProject(ada.as, world.workspaceId, {
        id: newId(),
        name: `Cross-team ${newId().slice(-6)}`,
        teamIds: [publicId, privateId],
      });

    beforeAll(async () => {
      publicId = (await world.aTeam("Shared", "SHR", ada)).id;
      privateId = (await aPrivateTeamOfAda()).id;
    });

    it("keeps the private team when someone who can't see it saves the team list", async () => {
      // Given Bob, who sees only the public team
      const project = await aSharedProject();
      // When he saves the project's teams as he sees them
      await updateProject(bob.as, world.workspaceId, project.id, { teamIds: [publicId] });
      // Then the private team is still linked
      const links = await db
        .select({ teamId: schema.projectTeam.teamId })
        .from(schema.projectTeam)
        .where(eq(schema.projectTeam.projectId, project.id));
      expect(links.map((l) => l.teamId).sort()).toEqual([publicId, privateId].sort());
    });

    describe("once its last public team is removed", () => {
      let projectId = "";
      beforeAll(async () => {
        projectId = (await aSharedProject()).id;
        await updateProject(ada.as, world.workspaceId, projectId, { teamIds: [privateId] });
      });

      it("hides the project from people outside the private team", async () => {
        const peek = updateProject(bob.as, world.workspaceId, projectId, { name: "Peek" });
        expect(await outcome(peek)).toBe("not_found");
      });

      it("keeps it editable for the private team's members", async () => {
        const edit = updateProject(ada.as, world.workspaceId, projectId, { name: "Still mine" });
        expect(await outcome(edit)).toBe("ok");
      });
    });
  });
});
