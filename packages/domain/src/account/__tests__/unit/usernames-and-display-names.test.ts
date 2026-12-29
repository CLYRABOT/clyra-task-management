import { describe, expect, it } from "vitest";
import { displayName, generateUsername, usernameBase, usernameSchema } from "../../index.ts";

const nobodyHasIt = () => false;

describe("Usernames picked for a new account", () => {
  it("derives a username from the person's name, without accents or punctuation", () => {
    expect(usernameBase("Ölly O'Brien")).toBe("olly.obrien");
  });

  it("joins the words of a name with a single dot, ignoring extra spaces", () => {
    expect(usernameBase("  Ann   Lee  ")).toBe("ann.lee");
  });

  it("collapses runs of separators and trims them from the ends", () => {
    expect(usernameBase("--__x__--")).toBe("x");
  });

  it("numbers the username when the name is already taken", () => {
    // Given ann.lee and ann.lee2 are taken
    const taken = new Set(["ann.lee", "ann.lee2"]);
    expect(generateUsername("Ann Lee", "a@x.io", (c) => taken.has(c))).toBe("ann.lee3");
  });

  it("uses the email's local part when the name has no usable characters", () => {
    expect(generateUsername("李", "mike.r@x.io", nobodyHasIt)).toBe("mike.r");
  });

  it("falls back to 'user' when neither the name nor the email gives a username", () => {
    expect(generateUsername("", "@x.io", nobodyHasIt)).toBe("user");
  });

  it("keeps a long, numbered username within the 32-character limit", () => {
    // Given a 40-letter name whose 32-letter cut is taken
    const name = generateUsername("a".repeat(40), "a@x.io", (c) => c === "a".repeat(32));
    // Then the suffix replaces the last letter instead of overflowing
    expect(name).toBe(`${"a".repeat(31)}2`);
    expect(usernameSchema.safeParse(name).success).toBe(true);
  });
});

describe("Usernames people type", () => {
  it("lowercases a username", () => {
    expect(usernameSchema.safeParse("Ok.Name").data).toBe("ok.name");
  });

  it("refuses a username that is too short", () => {
    expect(usernameSchema.safeParse("a").success).toBe(false);
  });

  it("refuses a username with spaces", () => {
    expect(usernameSchema.safeParse("no spaces").success).toBe(false);
  });
});

describe("How a person's name is shown", () => {
  const ann = { name: "Ann Lee", username: "ann" };

  it("shows the full name by default", () => {
    expect(displayName(ann)).toBe("Ann Lee");
  });

  it("shows the username to a viewer who prefers usernames", () => {
    expect(displayName(ann, { fullNames: false })).toBe("ann");
  });

  it("shows the full name to such a viewer when the person has no username", () => {
    expect(displayName({ name: "Bo" }, { fullNames: false })).toBe("Bo");
  });

  it("shows 'Unknown' for a person who no longer exists", () => {
    expect(displayName(null)).toBe("Unknown");
  });
});
