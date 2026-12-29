import { describe, expect, it } from "vitest";
import { parseReminderTime, reminderDistance, reminderPresets } from "../../index.ts";

// Friday 25 December 2026, 9:23 PM local time.
const now = new Date(2026, 11, 25, 21, 23);
/** A local time; 9:00 when no time is given. */
const at = (y: number, mo: number, d: number, h = 9, mi = 0) => new Date(y, mo - 1, d, h, mi);
const typed = (s: string) => parseReminderTime(s, now);

describe("Remind me menu", () => {
  const presets = Object.fromEntries(reminderPresets(now).map((p) => [p.id, p.at]));

  it("offers in one hour", () => {
    expect(presets.hour).toEqual(at(2026, 12, 25, 22, 23));
  });

  it("offers in three hours, past midnight", () => {
    expect(presets["3-hours"]).toEqual(at(2026, 12, 26, 0, 23));
  });

  it("offers tomorrow at 9:00", () => {
    expect(presets.tomorrow).toEqual(at(2026, 12, 26));
  });

  it("offers next Monday at 9:00", () => {
    expect(presets["next-week"]).toEqual(at(2026, 12, 28));
  });

  it("offers the same day next month at 9:00", () => {
    expect(presets.month).toEqual(at(2027, 1, 25));
  });

  it("clamps 'in a month' from the 31st to the end of the next month", () => {
    const month = reminderPresets(at(2027, 1, 31, 10)).find((p) => p.id === "month");
    expect(month?.at).toEqual(at(2027, 2, 28));
  });
});

describe("Typed reminder times: durations", () => {
  it.each([
    ["2 days", at(2026, 12, 27, 21, 23)],
    ["in 5 weeks", at(2027, 1, 29, 21, 23)],
    ["30 min", at(2026, 12, 25, 21, 53)],
    ["3h", at(2026, 12, 26, 0, 23)],
    ["an hour", at(2026, 12, 25, 22, 23)],
    ["a month", at(2027, 1, 25, 21, 23)],
    ["2 days from now", at(2026, 12, 27, 21, 23)],
  ])("reads %j as that long from now", (text, when) => {
    expect(typed(text)).toEqual(when);
  });
});

describe("Typed reminder times: a time of day", () => {
  it("means tomorrow when that time has passed today", () => {
    expect(typed("4 pm")).toEqual(at(2026, 12, 26, 16));
  });

  it("means today when that time is still ahead", () => {
    expect(typed("11:30pm")).toEqual(at(2026, 12, 25, 23, 30));
    expect(typed("at 22:00")).toEqual(at(2026, 12, 25, 22));
  });

  it("reads noon and 12am", () => {
    expect(typed("noon")).toEqual(at(2026, 12, 26, 12));
    expect(typed("12am")).toEqual(at(2026, 12, 26, 0));
  });
});

describe("Typed reminder times: days", () => {
  it.each([
    ["tomorrow", at(2026, 12, 26)],
    ["next week", at(2026, 12, 28)],
    ["monday", at(2026, 12, 28)],
    ["next thurs", at(2026, 12, 31)],
    ["weekend", at(2026, 12, 26)],
  ])("reads %j as that day at 9:00", (text, when) => {
    expect(typed(text)).toEqual(when);
  });

  it("reads today's weekday as next week's, not today", () => {
    expect(typed("fri")).toEqual(at(2027, 1, 1));
  });

  it.each([
    ["tomorrow 9am", at(2026, 12, 26, 9)],
    ["tomorrow at 4:30 pm", at(2026, 12, 26, 16, 30)],
    ["next fri 4 pm", at(2027, 1, 1, 16)],
    ["dec 31 at noon", at(2026, 12, 31, 12)],
  ])("reads %j as that day at that time", (text, when) => {
    expect(typed(text)).toEqual(when);
  });
});

describe("Typed reminder times: calendar dates", () => {
  it("reads a date still ahead this year", () => {
    expect(typed("dec 31")).toEqual(at(2026, 12, 31));
    expect(typed("31st december")).toEqual(at(2026, 12, 31));
  });

  it("rolls a date that has passed this year to next year", () => {
    expect(typed("jan 5")).toEqual(at(2027, 1, 5));
    expect(typed("march 3")).toEqual(at(2027, 3, 3));
  });

  it("reads an ISO date", () => {
    expect(typed("2027-02-14")).toEqual(at(2027, 2, 14));
  });
});

describe("Typed reminder times: refused", () => {
  it.each(["", "soon", "4 parsecs", "feb 30", "25:00", "13pm"])("refuses nonsense: %j", (text) => {
    expect(typed(text)).toBeNull();
  });

  it("refuses a time in the past", () => {
    expect(typed("2026-01-01")).toBeNull();
    expect(typed("today")).toBeNull();
  });

  it("refuses a time years away", () => {
    expect(typed("6 years")).toBeNull();
  });
});

describe("How far away a reminder is", () => {
  it.each([
    [at(2026, 12, 26, 9, 23), "12 hours from now"],
    [at(2026, 12, 25, 21, 24), "1 minute from now"],
    [at(2026, 12, 28, 21, 23), "3 days from now"],
    [at(2027, 2, 5, 21, 23), "6 weeks from now"],
  ])("says %s is %j", (when, said) => {
    expect(reminderDistance(when, now)).toBe(said);
  });

  it("says 'Now' for a reminder that is due", () => {
    expect(reminderDistance(at(2026, 12, 25, 21, 0), now)).toBe("Now");
  });
});
