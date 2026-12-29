import { describe, expect, it } from "vitest";
import { matchesSearch, SETTINGS_NAV } from "../../nav.ts";

const find = (q: string) =>
  SETTINGS_NAV.flatMap((g) => g.items)
    .filter((i) => matchesSearch(i, q))
    .map((i) => i.label);

describe("settings search", () => {
  it("matches labels and keywords", () => {
    expect(find("invite")).toEqual(["Members"]);
    expect(find("theme")).toEqual(["Preferences"]);
    expect(find("API KEYS")).toEqual(["Security & access"]);
  });

  it("shows everything for an empty query", () => {
    expect(find("  ")).toHaveLength(SETTINGS_NAV.flatMap((g) => g.items).length);
  });

  it("groups pages by area, in sidebar order", () => {
    expect(SETTINGS_NAV.map((g) => g.title)).toEqual([
      null,
      "Issues",
      "Projects",
      "Features",
      "Integrations",
      "Administration",
      "Account",
    ]);
  });

  it("hides the audit log from everyone but owners", () => {
    const audit = SETTINGS_NAV.flatMap((g) => g.items).find((i) => i.label === "Audit log");
    expect(audit?.visible?.("owner")).toBe(true);
    expect(audit?.visible?.("admin")).toBe(false);
  });
});
