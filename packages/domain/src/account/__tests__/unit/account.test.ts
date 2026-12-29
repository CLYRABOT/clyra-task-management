import { describe, expect, it } from "vitest";
import { displayName, generateUsername, usernameBase, usernameSchema } from "../../account.ts";

describe("usernames", () => {
  it("derives a base from a name", () => {
    expect(usernameBase("Ölly O'Brien")).toBe("olly.obrien");
    expect(usernameBase("  Ann   Lee  ")).toBe("ann.lee");
    expect(usernameBase("--__x__--")).toBe("x");
  });

  it("falls back to the email, then to user, and numbers collisions", () => {
    const taken = new Set(["ann.lee", "ann.lee2"]);
    expect(generateUsername("Ann Lee", "a@x.io", (c) => taken.has(c))).toBe("ann.lee3");
    expect(generateUsername("李", "mike.r@x.io", () => false)).toBe("mike.r");
    expect(generateUsername("", "@x.io", () => false)).toBe("user");
  });

  it("keeps long names within the limit after a suffix", () => {
    const long = "a".repeat(40);
    const name = generateUsername(long, "a@x.io", (c) => c === "a".repeat(32));
    expect(name).toHaveLength(32);
    expect(name.endsWith("2")).toBe(true);
    expect(usernameSchema.safeParse(name).success).toBe(true);
  });

  it("validates the format", () => {
    expect(usernameSchema.safeParse("Ok.Name").data).toBe("ok.name");
    expect(usernameSchema.safeParse("a").success).toBe(false);
    expect(usernameSchema.safeParse("no spaces").success).toBe(false);
  });
});

describe("displayName", () => {
  it("shows full names unless the viewer prefers usernames", () => {
    const u = { name: "Ann Lee", username: "ann" };
    expect(displayName(u)).toBe("Ann Lee");
    expect(displayName(u, { fullNames: false })).toBe("ann");
    expect(displayName({ name: "Bo" }, { fullNames: false })).toBe("Bo");
    expect(displayName(null)).toBe("Unknown");
  });
});
