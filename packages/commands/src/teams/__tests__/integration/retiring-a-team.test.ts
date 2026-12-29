import { createDb, runMigrations, schema } from "@clyra/db";
import { newId } from "@clyra/domain";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  CommandError,
  createComment,
  createProject,
  deleteTeam,
  retireTeam,
  unretireTeam,
  updateIssue,
  updateProject,
  updateTeam,
} from "../../../index.ts";
import { aWorld, type World } from "../../../testing/index.ts";

const url = process.env.DATABASE_URL ?? "";
const RETIRED = "conflict: Team is retired";

/** How a command ended, with the refusal's message: "conflict: Team is retired". */
const refusal = (p: Promise<unknown>) =>
  p.then(
    () => "ok",
    (e: unknown) => {
      if (e instanceof CommandError) return `${e.code}: ${e.message}`;
      throw e;
    },
  );

describe.skipIf(!url)("Teams: retiring a team", () => {
  const { db, pool } = createDb(url || "postgres://unused");
  let world: World;
  let active = "";

  const aProjectOf = (teamIds: string[]) =>
    createProject(world.owner.as, world.workspaceId, {
      id: newId(),
      name: `App ${newId().slice(-6)}`,
      teamIds,
    });
  const stateTypeOf = async (issueId: string) =>
    (
      await db
        .select({ type: schema.workflowState.type })
        .from(schema.issue)
        .innerJoin(schema.workflowState, eq(schema.workflowState.id, schema.issue.stateId))
        .where(eq(schema.issue.id, issueId))
    )[0]?.type;

  beforeAll(async () => {
    await runMigrations(url);
    world = await aWorld(db, "Retire");
    active = (await world.aTeam("Engineering", "ENG")).id;
  });
  afterAll(() => pool.end());

  describe("retired with open issues canceled", () => {
    let legacy = "";
    let openIssue = "";
    let ownProject = "";
    let sharedProject = "";
    let retired: Awaited<ReturnType<typeof retireTeam>>;

    beforeAll(async () => {
      // Given Legacy with an open issue, a project of its own and one shared with Engineering
      legacy = (await world.aTeam("Legacy", "LEG")).id;
      openIssue = (await world.anIssue(legacy, { title: "Still open" })).id;
      ownProject = (await aProjectOf([legacy])).id;
      sharedProject = (await aProjectOf([legacy, active])).id;
      retired = await retireTeam(world.owner.as, world.workspaceId, legacy, {
        openIssues: "cancel",
      });
    });

    it("marks the team retired", () => {
      expect(retired.retiredAt).not.toBeNull();
    });

    it("cancels its open issues", async () => {
      expect(await stateTypeOf(openIssue)).toBe("canceled");
    });

    it("freezes its issues", async () => {
      const edit = updateIssue(world.owner.as, world.workspaceId, openIssue, { title: "Nope" });
      expect(await refusal(edit)).toBe(RETIRED);
    });

    it("refuses new issues in it", async () => {
      expect(await refusal(world.anIssue(legacy, { title: "Nope" }))).toBe(RETIRED);
    });

    it("freezes the team's settings", async () => {
      const rename = updateTeam(world.owner.as, world.workspaceId, legacy, { name: "Renamed" });
      expect(await refusal(rename)).toBe(RETIRED);
    });

    it("refuses comments on its issues", async () => {
      const comment = createComment(world.owner.as, world.workspaceId, {
        id: newId(),
        issueId: openIssue,
        parentId: null,
        body: {
          type: "doc",
          content: [{ type: "paragraph", content: [{ type: "text", text: "Hi" }] }],
        } as never,
      });
      expect(await refusal(comment)).toBe(RETIRED);
    });

    it("freezes projects that belong only to it", async () => {
      const edit = updateProject(world.owner.as, world.workspaceId, ownProject, { name: "Frozen" });
      expect(await refusal(edit)).toBe(RETIRED);
    });

    it("keeps projects that still have an active team editable", async () => {
      const edit = updateProject(world.owner.as, world.workspaceId, sharedProject, {
        name: "Still live",
      });
      expect(await refusal(edit)).toBe("ok");
    });

    it("makes its issues editable again once the team is brought back", async () => {
      await unretireTeam(world.owner.as, world.workspaceId, legacy);
      const edit = updateIssue(world.owner.as, world.workspaceId, openIssue, { title: "Back" });
      expect(await refusal(edit)).toBe("ok");
    });
  });

  describe("retired with open issues kept", () => {
    let keep = "";
    let openIssue = "";
    beforeAll(async () => {
      keep = (await world.aTeam("Keep", "KEP")).id;
      openIssue = (await world.anIssue(keep, { title: "Kept open" })).id;
      await retireTeam(world.owner.as, world.workspaceId, keep, { openIssues: "keep" });
    });

    it("leaves its open issues as they were", async () => {
      expect(await stateTypeOf(openIssue)).not.toBe("canceled");
    });

    it("refuses retiring it twice", async () => {
      const again = retireTeam(world.owner.as, world.workspaceId, keep, { openIssues: "keep" });
      expect(await refusal(again)).toBe(RETIRED);
    });

    it("can still be deleted", async () => {
      const del = deleteTeam(world.owner.as, world.workspaceId, keep, { confirmKey: "KEP" });
      expect(await refusal(del)).toBe("ok");
    });
  });
});
