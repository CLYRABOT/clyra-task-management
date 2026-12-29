import { describe, expect, it } from "vitest";
import {
  createProjectSchema,
  formatPeriod,
  parsePlannedDate,
  periodEnd,
  periodStart,
  projectIconSchema,
} from "../../project.ts";

// A fixed "now": Wednesday, December 24, 2026 (local time).
const now = new Date(2026, 11, 24, 12);
const p = (text: string) => parsePlannedDate(text, now);

describe("planned dates", () => {
  it("normalizes to the first day of the period and finds its last day", () => {
    expect(periodStart("2027-11-14", "quarter")).toBe("2027-10-01");
    expect(periodStart("2027-08-03", "half")).toBe("2027-07-01");
    expect(periodStart("2027-08-03", "year")).toBe("2027-01-01");
    expect(periodEnd("2027-10-01", "quarter")).toBe("2027-12-31");
    expect(periodEnd("2028-02-01", "month")).toBe("2028-02-29");
    expect(periodEnd("2027-01-01", "half")).toBe("2027-06-30");
    expect(periodEnd("2027-05-20", "day")).toBe("2027-05-20");
  });

  it("formats each resolution", () => {
    expect(formatPeriod("2027-10-01", "quarter")).toBe("Q4 2027");
    expect(formatPeriod("2027-07-01", "half")).toBe("H2 2027");
    expect(formatPeriod("2027-01-01", "year")).toBe("2027");
    expect(formatPeriod("2027-05-01", "month", "en-US")).toBe("May 2027");
    expect(formatPeriod("2027-05-20", "day", "en-US")).toBe("May 20, 2027");
  });

  it("reads what people type", () => {
    expect(p("Q4 2027")).toEqual({ date: "2027-10-01", resolution: "quarter" });
    expect(p("q2 27")).toEqual({ date: "2027-04-01", resolution: "quarter" });
    expect(p("H2 2027")).toEqual({ date: "2027-07-01", resolution: "half" });
    expect(p("2027")).toEqual({ date: "2027-01-01", resolution: "year" });
    expect(p("May 2027")).toEqual({ date: "2027-05-01", resolution: "month" });
    expect(p("May 20, 2027")).toEqual({ date: "2027-05-20", resolution: "day" });
    expect(p("20 may 2027")).toEqual({ date: "2027-05-20", resolution: "day" });
    expect(p("05/20/2027")).toEqual({ date: "2027-05-20", resolution: "day" });
    expect(p("20/05/2027")).toEqual({ date: "2027-05-20", resolution: "day" });
    expect(p("2027-05-20")).toEqual({ date: "2027-05-20", resolution: "day" });
    expect(p("today")).toEqual({ date: "2026-12-24", resolution: "day" });
    expect(p("tomorrow")).toEqual({ date: "2026-12-25", resolution: "day" });
  });

  it("without a year, picks the next period that hasn't ended", () => {
    // Q4 2026 is still running; Q1 2026 is over, so Q1 means 2027.
    expect(p("Q4")).toEqual({ date: "2026-10-01", resolution: "quarter" });
    expect(p("Q1")).toEqual({ date: "2027-01-01", resolution: "quarter" });
    expect(p("dec")).toEqual({ date: "2026-12-01", resolution: "month" });
    expect(p("May")).toEqual({ date: "2027-05-01", resolution: "month" });
    expect(p("Dec 31")).toEqual({ date: "2026-12-31", resolution: "day" });
    expect(p("Dec 1")).toEqual({ date: "2027-12-01", resolution: "day" });
  });

  it("refuses what isn't a date", () => {
    for (const bad of [
      "",
      "soon",
      "Q5",
      "13/13/2027",
      "Feb 30 2027",
      "2027-02-30",
      "May 2027 2028",
    ])
      expect(p(bad), bad).toBeNull();
  });
});

describe("project input", () => {
  const base = { id: crypto.randomUUID(), name: "Launch", teamIds: [crypto.randomUUID()] };

  it("fills defaults and normalizes planned dates", () => {
    const v = createProjectSchema.parse({
      ...base,
      targetDate: { date: "2027-11-14", resolution: "quarter" },
    });
    expect(v).toMatchObject({ status: "backlog", priority: 0, memberIds: [], milestones: [] });
    expect(v.targetDate).toEqual({ date: "2027-10-01", resolution: "quarter" });
  });

  it("needs a team and dates in order", () => {
    expect(createProjectSchema.safeParse({ ...base, teamIds: [] }).success).toBe(false);
    const late = createProjectSchema.safeParse({
      ...base,
      startDate: { date: "2028-01-05", resolution: "day" },
      targetDate: { date: "2027-10-01", resolution: "quarter" },
    });
    expect(late.success).toBe(false);
    // A start inside the target's period is fine (the target means "by the end of Q4").
    const inside = createProjectSchema.safeParse({
      ...base,
      startDate: { date: "2027-11-30", resolution: "day" },
      targetDate: { date: "2027-10-01", resolution: "quarter" },
    });
    expect(inside.success).toBe(true);
  });

  it("icons are an emoji or a named icon", () => {
    expect(projectIconSchema.safeParse("🚀").success).toBe(true);
    expect(projectIconSchema.safeParse("icon:rocket").success).toBe(true);
    expect(projectIconSchema.safeParse("<script>").success).toBe(false);
    expect(projectIconSchema.safeParse("icon:../x").success).toBe(false);
  });
});
