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
} from "../../cycle.ts";

const twoWeeks = { durationWeeks: 2, startDay: 1, cooldownWeeks: 0, upcomingCount: 2 };

describe("cycle calendar", () => {
  it("reads today in the team's time zone", () => {
    const now = new Date("2026-12-24T23:30:00Z");
    expect(todayIn("UTC", now)).toBe("2026-12-24");
    expect(todayIn("Asia/Tashkent", now)).toBe("2026-12-25");
    expect(todayIn("America/Los_Angeles", now)).toBe("2026-12-24");
  });

  it("does date arithmetic across months and years", () => {
    expect(addDays("2026-12-30", 3)).toBe("2027-01-02");
    expect(weekdayOf("2026-12-24")).toBe(4);
    expect(previousStart("2026-12-24", 1)).toBe("2026-12-21");
    expect(previousStart("2026-12-21", 1)).toBe("2026-12-21");
    expect(nextStart("2026-12-24", 1)).toBe("2026-12-28");
    expect(nextStart("2026-12-28", 1)).toBe("2026-12-28");
  });

  it("starts a fresh schedule with a running cycle plus the upcoming ones", () => {
    expect(planCycles(twoWeeks, "2026-12-24", null)).toEqual([
      { startsOn: "2026-12-21", endsOn: "2027-01-04" },
      { startsOn: "2027-01-04", endsOn: "2027-01-18" },
      { startsOn: "2027-01-18", endsOn: "2027-02-01" },
    ]);
  });

  it("continues after the last cycle, leaving cooldown gaps", () => {
    const plan = planCycles({ ...twoWeeks, cooldownWeeks: 1 }, "2026-12-24", "2027-01-04");
    expect(plan).toEqual([
      { startsOn: "2027-01-11", endsOn: "2027-01-25" },
      { startsOn: "2027-02-01", endsOn: "2027-02-15" },
    ]);
  });

  it("skips periods that passed while nobody was scheduling", () => {
    const plan = planCycles(twoWeeks, "2027-03-03", "2027-01-04");
    expect(plan[0]).toEqual({ startsOn: "2027-03-01", endsOn: "2027-03-15" });
    expect(plan).toHaveLength(3);
  });

  it("aligns to a new start day", () => {
    const plan = planCycles(
      { ...twoWeeks, startDay: 3, upcomingCount: 1 },
      "2026-12-24",
      "2027-01-04",
    );
    expect(plan).toEqual([{ startsOn: "2027-01-06", endsOn: "2027-01-20" }]);
  });

  it("classifies cycles and scores them", () => {
    const c = { startsOn: "2026-12-21", endsOn: "2027-01-04", completedAt: null };
    expect(cyclePhase(c, "2026-12-24")).toBe("current");
    expect(cyclePhase(c, "2026-12-20")).toBe("upcoming");
    expect(cyclePhase(c, "2027-01-04")).toBe("past");
    expect(cycleSuccess({ scope: 8, started: 4, completed: 3 })).toBe(0.5);
    expect(cycleSuccess({ scope: 0, started: 0, completed: 0 })).toBeNull();
  });

  it("validates settings", () => {
    expect(cycleSettingsSchema.safeParse({ durationWeeks: 9 }).success).toBe(false);
    expect(cycleSettingsSchema.safeParse({ upcomingCount: 16 }).success).toBe(false);
    expect(cycleSettingsSchema.safeParse({ timeZone: "Mars/Olympus" }).success).toBe(false);
    expect(cycleSettingsSchema.safeParse({}).success).toBe(false);
    expect(
      cycleSettingsSchema.safeParse({ enabled: true, timeZone: "Europe/Berlin" }).success,
    ).toBe(true);
  });
});
