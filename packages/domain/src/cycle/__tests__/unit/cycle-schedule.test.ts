import { describe, expect, it } from "vitest";
import {
  addDays,
  cyclePhase,
  cycleSettingsSchema,
  cycleSuccess,
  nextStart,
  planCycles,
  previousStart,
  todayIn,
  weekdayOf,
} from "../../index.ts";

/** Two-week cycles starting on Monday, back to back, two planned ahead. */
const twoWeeklyFromMonday = { durationWeeks: 2, startDay: 1, cooldownWeeks: 0, upcomingCount: 2 };
const MONDAY = 1;
// Thursday, 24 December 2026.
const christmasEve = "2026-12-24";

describe("Cycle calendar: the team's today", () => {
  const lateOnChristmasEveUtc = new Date("2026-12-24T23:30:00Z");

  it("reads today in UTC for a UTC team", () => {
    expect(todayIn("UTC", lateOnChristmasEveUtc)).toBe("2026-12-24");
  });

  it("is already tomorrow for a team east of UTC", () => {
    expect(todayIn("Asia/Tashkent", lateOnChristmasEveUtc)).toBe("2026-12-25");
  });

  it("is still today for a team west of UTC", () => {
    expect(todayIn("America/Los_Angeles", lateOnChristmasEveUtc)).toBe("2026-12-24");
  });
});

describe("Cycle calendar: dates and weekdays", () => {
  it("counts days across a month and year boundary", () => {
    expect(addDays("2026-12-30", 3)).toBe("2027-01-02");
  });

  it("knows the weekday of a date (Sunday is 0)", () => {
    expect(weekdayOf(christmasEve)).toBe(4);
  });

  it("finds the most recent start day, which is today when today is a start day", () => {
    expect(previousStart(christmasEve, MONDAY)).toBe("2026-12-21");
    expect(previousStart("2026-12-21", MONDAY)).toBe("2026-12-21");
  });

  it("finds the coming start day, which is today when today is a start day", () => {
    expect(nextStart(christmasEve, MONDAY)).toBe("2026-12-28");
    expect(nextStart("2026-12-28", MONDAY)).toBe("2026-12-28");
  });
});

describe("Cycle planning", () => {
  it("starts a fresh schedule with a running cycle plus the upcoming ones", () => {
    expect(planCycles(twoWeeklyFromMonday, christmasEve, null)).toEqual([
      { startsOn: "2026-12-21", endsOn: "2027-01-04" },
      { startsOn: "2027-01-04", endsOn: "2027-01-18" },
      { startsOn: "2027-01-18", endsOn: "2027-02-01" },
    ]);
  });

  it("continues after the last cycle, leaving a cooldown gap between cycles", () => {
    // Given one cooldown week and a last cycle ending 4 January
    const plan = planCycles(
      { ...twoWeeklyFromMonday, cooldownWeeks: 1 },
      christmasEve,
      "2027-01-04",
    );
    expect(plan).toEqual([
      { startsOn: "2027-01-11", endsOn: "2027-01-25" },
      { startsOn: "2027-02-01", endsOn: "2027-02-15" },
    ]);
  });

  it("skips the periods that passed while nobody was scheduling", () => {
    // Given the last cycle ended in January and it is now March
    const plan = planCycles(twoWeeklyFromMonday, "2027-03-03", "2027-01-04");
    // Then planning resumes with the cycle running now, plus the upcoming two
    expect(plan[0]).toEqual({ startsOn: "2027-03-01", endsOn: "2027-03-15" });
    expect(plan).toHaveLength(3);
  });

  it("moves the next cycle to a new start day", () => {
    // Given the team switched its start day to Wednesday
    const plan = planCycles(
      { ...twoWeeklyFromMonday, startDay: 3, upcomingCount: 1 },
      christmasEve,
      "2027-01-04",
    );
    expect(plan).toEqual([{ startsOn: "2027-01-06", endsOn: "2027-01-20" }]);
  });
});

describe("Cycle phases and success", () => {
  const cycle = { startsOn: "2026-12-21", endsOn: "2027-01-04", completedAt: null };

  it("is current between its start and its end", () => {
    expect(cyclePhase(cycle, christmasEve)).toBe("current");
  });

  it("is upcoming before its start", () => {
    expect(cyclePhase(cycle, "2026-12-20")).toBe("upcoming");
  });

  it("is past from its end day on", () => {
    expect(cyclePhase(cycle, "2027-01-04")).toBe("past");
  });

  it("scores success as completed issues plus a quarter of started ones, over scope", () => {
    // (3 + 4 / 4) / 8
    expect(cycleSuccess({ scope: 8, started: 4, completed: 3 })).toBe(0.5);
  });

  it("gives an empty cycle no success score", () => {
    expect(cycleSuccess({ scope: 0, started: 0, completed: 0 })).toBeNull();
  });
});

describe("Cycle settings", () => {
  it("refuses cycles longer than eight weeks", () => {
    expect(cycleSettingsSchema.safeParse({ durationWeeks: 9 }).success).toBe(false);
  });

  it("refuses planning more than 15 cycles ahead", () => {
    expect(cycleSettingsSchema.safeParse({ upcomingCount: 16 }).success).toBe(false);
  });

  it("refuses an unknown time zone", () => {
    expect(cycleSettingsSchema.safeParse({ timeZone: "Mars/Olympus" }).success).toBe(false);
  });

  it("refuses a change that sets nothing", () => {
    expect(cycleSettingsSchema.safeParse({}).success).toBe(false);
  });

  it("accepts turning cycles on in a real time zone", () => {
    expect(
      cycleSettingsSchema.safeParse({ enabled: true, timeZone: "Europe/Berlin" }).success,
    ).toBe(true);
  });
});
