import { describe, expect, it } from "vitest";
import { slugify, suggestTeamKey, teamKeySchema, urlKeySchema } from "../../onboarding.ts";

describe("onboarding validation", () => {
  it("slugifies workspace names", () => {
    expect(slugify("Acme Inc.")).toBe("acme-inc");
    expect(slugify("  Café — Ünïcode  ")).toBe("cafe-unicode");
  });

  it("validates url keys", () => {
    expect(urlKeySchema.safeParse("acme").success).toBe(true);
    expect(urlKeySchema.safeParse("Acme").data).toBe("acme");
    expect(urlKeySchema.safeParse("ab").success).toBe(false);
    expect(urlKeySchema.safeParse("api").success).toBe(false);
    expect(urlKeySchema.safeParse("a--b").success).toBe(false);
  });

  it("suggests and validates team keys", () => {
    expect(suggestTeamKey("Engineering")).toBe("ENG");
    expect(suggestTeamKey("Product Design Team")).toBe("PDT");
    expect(teamKeySchema.safeParse("eng").data).toBe("ENG");
    expect(teamKeySchema.safeParse("1AB").success).toBe(false);
    expect(teamKeySchema.safeParse("TOOLONG").success).toBe(false);
  });
});
