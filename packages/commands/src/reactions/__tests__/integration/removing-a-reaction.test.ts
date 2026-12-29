import { createDb, runMigrations } from "@clyra/db";
import { newId } from "@clyra/domain";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createReaction,
  deleteIssue,
  deleteReaction,
  retireTeam,
  setTeamVisibility,
} from "../../../index.ts";
import { aWorld, outcome, type Person, type World } from "../../../testing/index.ts";

const url = process.env.DATABASE_URL ?? "";

describe.skipIf(!url)(
  "Issues: removing your own reaction follows the rules for adding one (IS5)",
  () => {
    const { db, pool } = createDb(url || "postgres://unused");
    let world: World;
    let ada: Person;
    let bob: Person;
    let keys = 0;

    /** Ada's public team, with an issue Bob reacted to. */
    async function bobsReaction() {
      const team = await world.aTeam("Web", `RW${++keys}`, ada);
      const issue = await world.anIssue(team.id, { title: "Shiny" }, ada);
      const reaction = await createReaction(bob.as, world.workspaceId, {
        id: newId(),
        issueId: issue.id,
        emoji: "👀",
      });
      return { team, issue, reaction };
    }
    const unreact = (reactionId: string) => deleteReaction(bob.as, world.workspaceId, reactionId);

    beforeAll(async () => {
      await runMigrations(url);
      world = await aWorld(db, "Unreact");
      ada = await world.aPerson("Ada");
      bob = await world.aPerson("Bob");
    });
    afterAll(() => pool.end());

    it("lets the person who reacted remove it", async () => {
      const { reaction } = await bobsReaction();
      expect(await outcome(unreact(reaction.id))).toBe("ok");
    });

    it("treats the reaction as missing once its team turned private without them", async () => {
      const { team, reaction } = await bobsReaction();
      await setTeamVisibility(ada.as, world.workspaceId, team.id, { private: true });
      expect(await outcome(unreact(reaction.id))).toBe("not_found");
    });

    it("treats the reaction as missing once its issue is deleted", async () => {
      const { issue, reaction } = await bobsReaction();
      await deleteIssue(ada.as, world.workspaceId, issue.id);
      expect(await outcome(unreact(reaction.id))).toBe("not_found");
    });

    it("refuses it on a retired team, which is read-only", async () => {
      const { team, reaction } = await bobsReaction();
      await retireTeam(world.owner.as, world.workspaceId, team.id, { openIssues: "keep" });
      expect(await outcome(unreact(reaction.id))).toBe("conflict");
    });
  },
);
