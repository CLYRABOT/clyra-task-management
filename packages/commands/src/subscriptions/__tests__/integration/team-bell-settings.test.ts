import { createDb, runMigrations, schema } from "@clyra/db";
import { newId } from "@clyra/domain";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTeamNotificationSetting, updateTeamNotificationSetting } from "../../../index.ts";
import { aWorld, outcome, type Person, type World } from "../../../testing/index.ts";

const url = process.env.DATABASE_URL ?? "";

describe.skipIf(!url)("Team bell: notification settings per person", () => {
  const { db, pool } = createDb(url || "postgres://unused");
  let world: World;
  let member: Person;
  let otherMember: Person;
  let privateTeamId = "";
  let teams = 0;

  /** A person keeps one setting per team, so each case gets its own open team. */
  const anOpenTeam = async () => {
    teams += 1;
    return (await world.aTeam(`Team ${teams}`, `T${teams}`)).id;
  };
  const aSetting = async (by: Person, over: { teamId?: string; issueAdded?: boolean } = {}) =>
    createTeamNotificationSetting(by.as, world.workspaceId, {
      id: newId(),
      teamId: over.teamId ?? (await anOpenTeam()),
      ...over,
    });

  beforeAll(async () => {
    await runMigrations(url);
    world = await aWorld(db, "Bell");
    member = await world.aPerson("Member", "member");
    otherMember = await world.aPerson("Other", "member");
    privateTeamId = (await world.aTeam("Secret", "SEC")).id;
    await db.update(schema.team).set({ private: true }).where(eq(schema.team.id, privateTeamId));
  });
  afterAll(() => pool.end());

  it("stores the person's choices for a team, leaving the rest off", async () => {
    const teamId = await anOpenTeam();
    const setting = await aSetting(member, { teamId, issueAdded: true });
    expect(setting).toMatchObject({
      userId: member.id,
      teamId,
      issueAdded: true,
      issueDone: false,
    });
  });

  it("changes one choice and keeps the others", async () => {
    const setting = await aSetting(member, { issueAdded: true });
    const next = await updateTeamNotificationSetting(member.as, world.workspaceId, setting.id, {
      issueDone: true,
    });
    expect(next).toMatchObject({ issueAdded: true, issueDone: true });
  });

  it("syncs the setting only to its owner", async () => {
    const before = await world.syncHead();
    const setting = await aSetting(member, { issueAdded: true });
    await updateTeamNotificationSetting(member.as, world.workspaceId, setting.id, {
      issueDone: true,
    });
    const actions = (await world.syncedSince(before))
      .filter((a) => a.model === "team_notification_setting")
      .map((a) => `${a.action}:${[...a.syncGroups].join(",")}`);
    expect(actions).toEqual([`I:user:${member.id}`, `U:user:${member.id}`]);
  });

  it("refuses a private team the person isn't in", async () => {
    expect(await outcome(aSetting(member, { teamId: privateTeamId }))).toBe("not_found");
  });

  it("treats someone else's setting as missing", async () => {
    const setting = await aSetting(member);
    expect(
      await outcome(
        updateTeamNotificationSetting(otherMember.as, world.workspaceId, setting.id, {
          issueDone: false,
        }),
      ),
    ).toBe("not_found");
  });
});
