import { describe, expect, it } from "vitest";
import { createProjectSchema, projectIconSchema } from "../../index.ts";

const launch = { id: crypto.randomUUID(), name: "Launch", teamIds: [crypto.randomUUID()] };

describe("Creating a project", () => {
  it("starts in backlog with no priority, members or milestones", () => {
    expect(createProjectSchema.parse(launch)).toMatchObject({
      status: "backlog",
      priority: 0,
      memberIds: [],
      milestones: [],
    });
  });

  it("stores a target quarter as the quarter's first day", () => {
    const project = createProjectSchema.parse({
      ...launch,
      targetDate: { date: "2027-11-14", resolution: "quarter" },
    });
    expect(project.targetDate).toEqual({ date: "2027-10-01", resolution: "quarter" });
  });

  it("refuses a project without a team", () => {
    expect(createProjectSchema.safeParse({ ...launch, teamIds: [] }).success).toBe(false);
  });

  it("refuses a start after the target period has ended", () => {
    const late = createProjectSchema.safeParse({
      ...launch,
      startDate: { date: "2028-01-05", resolution: "day" },
      targetDate: { date: "2027-10-01", resolution: "quarter" },
    });
    expect(late.success).toBe(false);
  });

  it("accepts a start inside the target period, since the target means 'by the end of Q4'", () => {
    const inside = createProjectSchema.safeParse({
      ...launch,
      startDate: { date: "2027-11-30", resolution: "day" },
      targetDate: { date: "2027-10-01", resolution: "quarter" },
    });
    expect(inside.success).toBe(true);
  });
});

describe("Project icons", () => {
  it("accepts an emoji", () => {
    expect(projectIconSchema.safeParse("🚀").success).toBe(true);
  });

  it("accepts a named icon", () => {
    expect(projectIconSchema.safeParse("icon:rocket").success).toBe(true);
  });

  it("refuses markup", () => {
    expect(projectIconSchema.safeParse("<script>").success).toBe(false);
  });

  it("refuses an icon name that looks like a path", () => {
    expect(projectIconSchema.safeParse("icon:../x").success).toBe(false);
  });
});
