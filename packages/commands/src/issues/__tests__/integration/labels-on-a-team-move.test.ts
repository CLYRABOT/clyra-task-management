import { createDb, runMigrations, schema } from "@clyra/db";
import { newId } from "@clyra/domain";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createLabel, createTeam, updateIssue } from "../../../index.ts";
import { aWorld, type World } from "../../../testing/index.ts";

const url = process.env.DATABASE_URL ?? "";

describe.skipIf(!url)("Issues: labels when an issue moves to another team (IS10)", () => {
  const { db, pool } = createDb(url || "postgres://unused");
  let world: World;
  let platform = "";
  let web = "";
  let mobile = "";
  let ops = "";
  let infra = "";

  const subTeamOf = async (parentId: string, name: string, key: string) =>
    (await createTeam(world.owner.as, world.workspaceId, { name, key, parentId })).id;
  /** A Web issue labelled with Platform's "Infra" label, which Web inherits. */
  const aWebIssueLabelledInfra = () => world.anIssue(web, { labelIds: [infra] });
  const labelsOf = async (issueId: string) =>
    (
      await db
        .select({ labelId: schema.issueLabel.labelId })
        .from(schema.issueLabel)
        .where(eq(schema.issueLabel.issueId, issueId))
    ).map((l) => l.labelId);
  const moveTo = (issueId: string, teamId: string) =>
    updateIssue(world.owner.as, world.workspaceId, issueId, { teamId });

  beforeAll(async () => {
    await runMigrations(url);
    world = await aWorld(db, "Inherited labels");
    // Given Platform with sub-teams Web and Mobile, an unrelated Ops team, and Platform's "Infra"
    platform = (await world.aTeam("Platform", "PLT")).id;
    web = await subTeamOf(platform, "Web", "WEB");
    mobile = await subTeamOf(platform, "Mobile", "MOB");
    ops = (await world.aTeam("Ops", "OPS")).id;
    infra = (
      await createLabel(world.owner.as, world.workspaceId, {
        id: newId(),
        teamId: platform,
        name: "Infra",
        color: "#4F46E5",
      })
    ).id;
  });
  afterAll(() => pool.end());

  it("drops a label inherited from a team above when the new team can't use it", async () => {
    const issue = await aWebIssueLabelledInfra();
    await moveTo(issue.id, ops);
    expect(await labelsOf(issue.id)).toEqual([]);
  });

  it("keeps a label of a team above both the old and the new team", async () => {
    const issue = await aWebIssueLabelledInfra();
    await moveTo(issue.id, mobile);
    expect(await labelsOf(issue.id)).toEqual([infra]);
  });

  it("swaps an inherited label for the new team's label of the same name", async () => {
    // Given Ops has its own "infra" label
    const theirs = (
      await createLabel(world.owner.as, world.workspaceId, {
        id: newId(),
        teamId: ops,
        name: "infra",
        color: "#4F46E5",
      })
    ).id;
    const issue = await aWebIssueLabelledInfra();
    await moveTo(issue.id, ops);
    expect(await labelsOf(issue.id)).toEqual([theirs]);
  });
});
