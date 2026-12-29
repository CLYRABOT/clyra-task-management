import { describe, expect, it } from "vitest";
import { slugify, suggestTeamKey, teamKeySchema, urlKeySchema } from "../../index.ts";

describe("Workspace URLs", () => {
  it("suggests a URL from the workspace name", () => {
    expect(slugify("Acme Inc.")).toBe("acme-inc");
  });

  it("drops accents, dashes and spaces around the name from the suggestion", () => {
    expect(slugify("  Café — Ünïcode  ")).toBe("cafe-unicode");
  });

  it("accepts a lowercase URL", () => {
    expect(urlKeySchema.safeParse("acme").success).toBe(true);
  });

  it("lowercases a URL typed with capitals", () => {
    expect(urlKeySchema.safeParse("Acme").data).toBe("acme");
  });

  it("refuses a URL shorter than three characters", () => {
    expect(urlKeySchema.safeParse("ab").success).toBe(false);
  });

  it("refuses a reserved URL such as api", () => {
    expect(urlKeySchema.safeParse("api").success).toBe(false);
  });

  it("refuses a URL with two dashes in a row", () => {
    expect(urlKeySchema.safeParse("a--b").success).toBe(false);
  });
});

describe("Team keys", () => {
  it("suggests the first three letters of a one-word team name", () => {
    expect(suggestTeamKey("Engineering")).toBe("ENG");
  });

  it("suggests the initials of a several-word team name", () => {
    expect(suggestTeamKey("Product Design Team")).toBe("PDT");
  });

  it("uppercases a typed key", () => {
    expect(teamKeySchema.safeParse("eng").data).toBe("ENG");
  });

  it("refuses a key starting with a digit", () => {
    expect(teamKeySchema.safeParse("1AB").success).toBe(false);
  });

  it("refuses a key longer than five characters", () => {
    expect(teamKeySchema.safeParse("TOOLONG").success).toBe(false);
  });
});
