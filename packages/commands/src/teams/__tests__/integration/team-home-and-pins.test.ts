import { createDb, runMigrations, schema } from "@clyra/db";
import { newId } from "@clyra/domain";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createProject, pinTeamResource, unpinTeamResource, updateTeam } from "../../../index.ts";
import { aWorld, outcome, type Person, type World } from "../../../testing/index.ts";

const url = process.env.DATABASE_URL ?? "";

describe.skipIf(!url)("Teams: the team home's description and pinned resources", () => {
  const { db, pool } = createDb(url || "postgres://unused");
  let world: World;
  let guest: Person;
  let team = "";
  let other = "";

  const pin = (input: Parameters<typeof pinTeamResource>[3], by: Person = world.owner) =>
    pinTeamResource(by.as, world.workspaceId, team, input);
  const aProjectOf = (teamId: string) =>
    createProject(world.owner.as, world.workspaceId, {
      id: newId(),
      name: `Launch ${newId().slice(-6)}`,
      teamIds: [teamId],
    });

  beforeAll(async () => {
    await runMigrations(url);
    world = await aWorld(db, "Home");
    team = (await world.aTeam("Engineering", "ENG")).id;
    other = (await world.aTeam("Ops", "OPS")).id;
    guest = await world.aPerson("Guest", "guest");
  });
  afterAll(() => pool.end());

  describe("description", () => {
    it("stores the description trimmed", async () => {
      const saved = await updateTeam(world.owner.as, world.workspaceId, team, {
        description: "  Builds the API  ",
      });
      expect(saved.description).toBe("Builds the API");
    });

    it("clears an empty description", async () => {
      const saved = await updateTeam(world.owner.as, world.workspaceId, team, { description: "" });
      expect(saved.description).toBeNull();
    });
  });

  describe("pinning", () => {
    it("pins a link, adding https:// when it's missing", async () => {
      const link = await pin({ kind: "link", url: "docs.example.com/runbook", title: "Runbook" });
      expect(link).toMatchObject({ kind: "link", url: "https://docs.example.com/runbook" });
    });

    it("puts each new pin after the last one", async () => {
      const link = await pin({ kind: "link", url: "https://first.dev" });
      const issue = await world.anIssue(team, { title: "Pin me" });
      const next = await pin({ kind: "issue", targetId: issue.id });
      expect(next.sortOrder).toBe(link.sortOrder + 1);
    });

    it("refuses pinning the same issue twice", async () => {
      const issue = await world.anIssue(team, { title: "Pin once" });
      await pin({ kind: "issue", targetId: issue.id });
      expect(await outcome(pin({ kind: "issue", targetId: issue.id }))).toBe("conflict");
    });

    it("pins one of the team's projects", async () => {
      const project = await aProjectOf(team);
      expect(await outcome(pin({ kind: "project", targetId: project.id }))).toBe("ok");
    });

    it("syncs a pin to the team only", async () => {
      const head = await world.syncHead();
      const link = await pin({ kind: "link", url: "https://synced.dev" });
      const [action] = (await world.syncedSince(head)).filter((a) => a.modelId === link.id);
      expect(action?.syncGroups).toEqual([`team:${team}`]);
    });

    it("refuses another team's issue", async () => {
      const foreign = await world.anIssue(other, { title: "Not ours" });
      expect(await outcome(pin({ kind: "issue", targetId: foreign.id }))).toBe("validation");
    });

    it("refuses another team's project", async () => {
      const elsewhere = await aProjectOf(other);
      expect(await outcome(pin({ kind: "project", targetId: elsewhere.id }))).toBe("validation");
    });

    it("refuses a link that isn't http(s)", async () => {
      expect(await outcome(pin({ kind: "link", url: "javascript:alert(1)" }))).toBe("validation");
    });

    it("refuses guests", async () => {
      const attempt = pin({ kind: "link", url: "https://x.dev" }, guest);
      expect(await outcome(attempt)).not.toBe("ok");
    });
  });

  describe("unpinning", () => {
    it("refuses unpinning through a team that doesn't hold the pin", async () => {
      const link = await pin({ kind: "link", url: "https://a.dev" });
      const unpin = unpinTeamResource(world.owner.as, world.workspaceId, other, link.id);
      expect(await outcome(unpin)).toBe("not_found");
    });

    it("removes the pin", async () => {
      const link = await pin({ kind: "link", url: "https://b.dev" });
      await unpinTeamResource(world.owner.as, world.workspaceId, team, link.id);
      const left = await db
        .select()
        .from(schema.teamResource)
        .where(eq(schema.teamResource.id, link.id));
      expect(left).toHaveLength(0);
    });
  });
});
