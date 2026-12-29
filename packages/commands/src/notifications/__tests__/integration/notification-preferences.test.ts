import { createDb, runMigrations } from "@clyra/db";
import { DEFAULT_NOTIFICATION_PREFERENCES } from "@clyra/domain";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getNotificationPreferences, updateNotificationPreferences } from "../../../index.ts";
import { aWorld, outcome, type World } from "../../../testing/index.ts";

const url = process.env.DATABASE_URL ?? "";

describe.skipIf(!url)("Notification preferences", () => {
  const { db, pool } = createDb(url || "postgres://unused");
  let world: World;

  beforeAll(async () => {
    await runMigrations(url);
    world = await aWorld(db, "Prefs");
  });
  afterAll(() => pool.end());

  it("starts everyone on the defaults", async () => {
    const newcomer = await world.aPerson("Newcomer");
    expect(await getNotificationPreferences(db, newcomer.id)).toEqual(
      DEFAULT_NOTIFICATION_PREFERENCES,
    );
  });

  it("changes only the settings given and keeps the rest", async () => {
    const member = await world.aPerson("Member");
    const next = await updateNotificationPreferences(member.as, {
      inbox: { comments: false },
      emailMode: "immediate",
    });
    expect(next.inbox).toEqual({ ...DEFAULT_NOTIFICATION_PREFERENCES.inbox, comments: false });
    expect(next.emailMode).toBe("immediate");
  });

  it("remembers the changed settings", async () => {
    const member = await world.aPerson("Member");
    const next = await updateNotificationPreferences(member.as, {
      inbox: { comments: false },
      emailMode: "immediate",
    });
    expect(await getNotificationPreferences(db, member.id)).toEqual(next);
  });

  it("refuses an email mode that doesn't exist", async () => {
    const member = await world.aPerson("Member");
    expect(
      await outcome(updateNotificationPreferences(member.as, { emailMode: "hourly" as never })),
    ).toBe("validation");
  });
});
