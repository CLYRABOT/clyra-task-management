import { describe, expect, it } from "vitest";
import {
  parseReminderTime,
  reminderDistance,
  reminderMatches,
  reminderPresets,
  type SyncedReminder,
  setReminderSchema,
} from "../../reminder.ts";

// Friday 25 December 2026, 9:23 PM local time.
const now = new Date(2026, 11, 25, 21, 23);
const local = (y: number, mo: number, d: number, h = 9, mi = 0) => new Date(y, mo - 1, d, h, mi);
const parse = (s: string) => parseReminderTime(s, now);

describe("reminderPresets", () => {
  it("offers the Remind me menu's choices", () => {
    const presets = Object.fromEntries(reminderPresets(now).map((p) => [p.id, p.at]));
    expect(presets.hour).toEqual(local(2026, 12, 25, 22, 23));
    expect(presets["3-hours"]).toEqual(local(2026, 12, 26, 0, 23));
    expect(presets.tomorrow).toEqual(local(2026, 12, 26));
    expect(presets["next-week"]).toEqual(local(2026, 12, 28)); // Monday
    expect(presets.month).toEqual(local(2027, 1, 25));
  });

  it("clamps a month from the 31st to the end of the next month", () => {
    const month = reminderPresets(local(2027, 1, 31, 10)).find((p) => p.id === "month");
    expect(month?.at).toEqual(local(2027, 2, 28));
  });
});

describe("parseReminderTime", () => {
  it("reads durations", () => {
    expect(parse("2 days")).toEqual(local(2026, 12, 27, 21, 23));
    expect(parse("in 5 weeks")).toEqual(local(2027, 1, 29, 21, 23));
    expect(parse("30 min")).toEqual(local(2026, 12, 25, 21, 53));
    expect(parse("3h")).toEqual(local(2026, 12, 26, 0, 23));
    expect(parse("an hour")).toEqual(local(2026, 12, 25, 22, 23));
    expect(parse("a month")).toEqual(local(2027, 1, 25, 21, 23));
    expect(parse("2 days from now")).toEqual(local(2026, 12, 27, 21, 23));
  });

  it("reads a time of day as its next occurrence", () => {
    expect(parse("4 pm")).toEqual(local(2026, 12, 26, 16)); // 4 pm today has passed
    expect(parse("11:30pm")).toEqual(local(2026, 12, 25, 23, 30));
    expect(parse("at 22:00")).toEqual(local(2026, 12, 25, 22));
    expect(parse("noon")).toEqual(local(2026, 12, 26, 12));
    expect(parse("12am")).toEqual(local(2026, 12, 26, 0));
  });

  it("reads days, with 9:00 when no time is given", () => {
    expect(parse("tomorrow")).toEqual(local(2026, 12, 26));
    expect(parse("next week")).toEqual(local(2026, 12, 28));
    expect(parse("monday")).toEqual(local(2026, 12, 28));
    expect(parse("fri")).toEqual(local(2027, 1, 1)); // the next Friday, not today
    expect(parse("next thurs")).toEqual(local(2026, 12, 31));
    expect(parse("weekend")).toEqual(local(2026, 12, 26));
  });

  it("reads a day with a time", () => {
    expect(parse("tomorrow 9am")).toEqual(local(2026, 12, 26, 9));
    expect(parse("tomorrow at 4:30 pm")).toEqual(local(2026, 12, 26, 16, 30));
    expect(parse("next fri 4 pm")).toEqual(local(2027, 1, 1, 16));
    expect(parse("dec 31 at noon")).toEqual(local(2026, 12, 31, 12));
  });

  it("reads calendar dates, rolling a past one to next year", () => {
    expect(parse("dec 31")).toEqual(local(2026, 12, 31));
    expect(parse("31st december")).toEqual(local(2026, 12, 31));
    expect(parse("jan 5")).toEqual(local(2027, 1, 5));
    expect(parse("march 3")).toEqual(local(2027, 3, 3));
    expect(parse("2027-02-14")).toEqual(local(2027, 2, 14));
  });

  it("returns null for nonsense, the past and the far future", () => {
    for (const s of ["", "soon", "4 parsecs", "feb 30", "25:00", "13pm", "2026-01-01", "today"])
      expect(parse(s), s).toBeNull();
    expect(parse("6 years")).toBeNull();
  });
});

describe("reminderDistance", () => {
  it("says how far away a reminder is", () => {
    expect(reminderDistance(local(2026, 12, 26, 9, 23), now)).toBe("12 hours from now");
    expect(reminderDistance(local(2026, 12, 25, 21, 24), now)).toBe("1 minute from now");
    expect(reminderDistance(local(2026, 12, 28, 21, 23), now)).toBe("3 days from now");
    expect(reminderDistance(local(2027, 2, 5, 21, 23), now)).toBe("6 weeks from now");
    expect(reminderDistance(local(2026, 12, 25, 21, 0), now)).toBe("Now");
  });
});

describe("reminder schemas", () => {
  const id = "0190a1b2-0000-7000-8000-000000000001";
  it("takes an issue or a document target", () => {
    const ok = setReminderSchema.safeParse({
      id,
      target: { kind: "document", documentId: id },
      remindAt: "2027-01-01T09:00:00.000Z",
    });
    expect(ok.success).toBe(true);
    const bad = setReminderSchema.safeParse({
      id,
      target: { kind: "project", projectId: id },
      remindAt: "2027-01-01T09:00:00.000Z",
    });
    expect(bad.success).toBe(false);
  });

  it("matches a reminder to its target", () => {
    const r = { issueId: null, documentId: id } as SyncedReminder;
    expect(reminderMatches(r, { kind: "document", documentId: id })).toBe(true);
    expect(reminderMatches(r, { kind: "issue", issueId: id })).toBe(false);
  });
});
