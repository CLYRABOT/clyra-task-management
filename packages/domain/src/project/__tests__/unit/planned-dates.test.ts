import { describe, expect, it } from "vitest";
import { formatPeriod, parsePlannedDate, periodEnd, periodStart } from "../../index.ts";

// A fixed "now": Thursday, December 24, 2026 (local time).
const now = new Date(2026, 11, 24, 12);
const typed = (text: string) => parsePlannedDate(text, now);

describe("Planned dates: periods", () => {
  it("stores a quarter as its first day", () => {
    expect(periodStart("2027-11-14", "quarter")).toBe("2027-10-01");
  });

  it("stores a half-year as its first day", () => {
    expect(periodStart("2027-08-03", "half")).toBe("2027-07-01");
  });

  it("stores a year as its first day", () => {
    expect(periodStart("2027-08-03", "year")).toBe("2027-01-01");
  });

  it("ends a quarter on its last day", () => {
    expect(periodEnd("2027-10-01", "quarter")).toBe("2027-12-31");
  });

  it("ends February on the 29th in a leap year", () => {
    expect(periodEnd("2028-02-01", "month")).toBe("2028-02-29");
  });

  it("ends the first half on June 30", () => {
    expect(periodEnd("2027-01-01", "half")).toBe("2027-06-30");
  });

  it("ends a day on that day", () => {
    expect(periodEnd("2027-05-20", "day")).toBe("2027-05-20");
  });
});

describe("Planned dates: how they are shown", () => {
  it.each([
    ["2027-10-01", "quarter", "Q4 2027"],
    ["2027-07-01", "half", "H2 2027"],
    ["2027-01-01", "year", "2027"],
    ["2027-05-01", "month", "May 2027"],
    ["2027-05-20", "day", "May 20, 2027"],
  ] as const)("shows %s at %s resolution as %s", (date, resolution, shown) => {
    expect(formatPeriod(date, resolution, "en-US")).toBe(shown);
  });
});

describe("Planned dates: what people type", () => {
  it.each([
    ["Q4 2027", "2027-10-01", "quarter"],
    ["q2 27", "2027-04-01", "quarter"],
    ["H2 2027", "2027-07-01", "half"],
    ["2027", "2027-01-01", "year"],
    ["May 2027", "2027-05-01", "month"],
    ["May 20, 2027", "2027-05-20", "day"],
    ["20 may 2027", "2027-05-20", "day"],
    ["05/20/2027", "2027-05-20", "day"],
    ["20/05/2027", "2027-05-20", "day"],
    ["2027-05-20", "2027-05-20", "day"],
    ["today", "2026-12-24", "day"],
    ["tomorrow", "2026-12-25", "day"],
  ] as const)("reads %j as %s (%s)", (text, date, resolution) => {
    expect(typed(text)).toEqual({ date, resolution });
  });

  it("reads a quarter without a year as this year's while it is still running", () => {
    expect(typed("Q4")).toEqual({ date: "2026-10-01", resolution: "quarter" });
  });

  it("reads a quarter without a year as next year's once this year's is over", () => {
    expect(typed("Q1")).toEqual({ date: "2027-01-01", resolution: "quarter" });
  });

  it("reads the current month without a year as this year's", () => {
    expect(typed("dec")).toEqual({ date: "2026-12-01", resolution: "month" });
  });

  it("reads a month that is over without a year as next year's", () => {
    expect(typed("May")).toEqual({ date: "2027-05-01", resolution: "month" });
  });

  it("reads a day still ahead without a year as this year's", () => {
    expect(typed("Dec 31")).toEqual({ date: "2026-12-31", resolution: "day" });
  });

  it("reads a day that has passed without a year as next year's", () => {
    expect(typed("Dec 1")).toEqual({ date: "2027-12-01", resolution: "day" });
  });

  it.each(["", "soon", "Q5", "13/13/2027", "Feb 30 2027", "2027-02-30", "May 2027 2028"])(
    "refuses %j as a date",
    (text) => {
      expect(typed(text)).toBeNull();
    },
  );
});
