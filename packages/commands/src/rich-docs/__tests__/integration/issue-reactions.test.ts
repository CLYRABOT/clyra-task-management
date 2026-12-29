import { createDb, runMigrations, schema } from "@clyra/db";
import { newId } from "@clyra/domain";
import { and, asc, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createReaction, deleteReaction } from "../../../index.ts";
import { aWorld, outcome, type Person, type World } from "../../../testing/index.ts";

const url = process.env.DATABASE_URL ?? "";

describe.skipIf(!url)("Issues: emoji reactions", () => {
  const { db, pool } = createDb(url || "postgres://unused");
  let world: World;
  let outsider: Person;
  let teamId = "";

  const anIssueId = async () => (await world.anIssue(teamId, { title: "Doc" })).id;
  const react = (by: Person, issueId: string, emoji = "✅") =>
    createReaction(by.as, world.workspaceId, { id: newId(), issueId, emoji });

  beforeAll(async () => {
    await runMigrations(url);
    world = await aWorld(db, "Reactions");
    outsider = await world.anOutsider();
    teamId = (await world.aTeam("Docs", "DOC")).id;
  });
  afterAll(() => pool.end());

  it("records a reaction by the person who reacted", async () => {
    expect(await react(world.owner, await anIssueId())).toMatchObject({
      emoji: "✅",
      userId: world.owner.id,
    });
  });

  it("allows one reaction per person per emoji", async () => {
    const issueId = await anIssueId();
    await react(world.owner, issueId);
    expect(await outcome(react(world.owner, issueId))).toBe("conflict");
  });

  it("refuses text that isn't a single emoji", async () => {
    const issueId = await anIssueId();
    expect(await outcome(react(world.owner, issueId, "hi"))).toBe("validation");
    expect(await outcome(react(world.owner, issueId, "✅ and some text"))).toBe("validation");
  });

  it("accepts a keycap emoji", async () => {
    expect((await react(world.owner, await anIssueId(), "1️⃣")).emoji).toBe("1️⃣");
  });

  it("treats the issue as missing for someone outside the workspace", async () => {
    expect(await outcome(react(outsider, await anIssueId()))).toBe("not_found");
  });

  it("refuses removing someone else's reaction", async () => {
    const r = await react(world.owner, await anIssueId());
    await expect(deleteReaction(outsider.as, world.workspaceId, r.id)).rejects.toBeTruthy();
  });

  it("syncs adding and removing a reaction to the issue's team", async () => {
    const r = await react(world.owner, await anIssueId());
    await deleteReaction(world.owner.as, world.workspaceId, r.id);
    const actions = await db
      .select()
      .from(schema.syncAction)
      .where(
        and(eq(schema.syncAction.modelId, r.id), eq(schema.syncAction.model, "issue_reaction")),
      )
      .orderBy(asc(schema.syncAction.syncId));
    expect(actions.map((x) => [x.action, x.syncGroups])).toEqual([
      ["I", [`team:${teamId}`]],
      ["D", [`team:${teamId}`]],
    ]);
  });
});
