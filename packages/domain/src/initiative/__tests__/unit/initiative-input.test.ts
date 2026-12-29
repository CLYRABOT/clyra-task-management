import { describe, expect, it } from "vitest";
import {
  createInitiativeSchema,
  initiativeUpdateEditSchema,
  updateInitiativeSchema,
} from "../../index.ts";

const id = "0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b";

describe("Initiative labels", () => {
  it("creates an initiative without labels when none are given", () => {
    expect(createInitiativeSchema.parse({ id, name: "Grow" }).labelIds).toEqual([]);
  });

  it("accepts new labels when editing an initiative", () => {
    expect(updateInitiativeSchema.parse({ labelIds: [id] })).toEqual({ labelIds: [id] });
  });

  it("refuses a label that isn't a label id", () => {
    expect(updateInitiativeSchema.safeParse({ labelIds: ["nope"] }).success).toBe(false);
  });
});

describe("Editing an initiative update", () => {
  it("refuses an edit that changes neither the health nor the body", () => {
    expect(initiativeUpdateEditSchema.safeParse({}).success).toBe(false);
  });

  it("accepts changing only the health", () => {
    expect(initiativeUpdateEditSchema.safeParse({ health: "at_risk" }).success).toBe(true);
  });

  it("refuses a health that doesn't exist", () => {
    expect(initiativeUpdateEditSchema.safeParse({ health: "great" }).success).toBe(false);
  });
});
