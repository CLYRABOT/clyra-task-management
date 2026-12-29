import { describe, expect, it } from "vitest";
import { branchSlug, gitBranchName } from "../../index.ts";

const base = { identifier: "VGF-2", title: "Afaasdf", username: "mrdiyorbekjuraev" };

describe("git branch names", () => {
  it("builds each format", () => {
    expect(gitBranchName({ ...base, format: "username/identifier-title" })).toBe(
      "mrdiyorbekjuraev/vgf-2-afaasdf",
    );
    expect(gitBranchName({ ...base, format: "identifier-title" })).toBe("vgf-2-afaasdf");
    expect(gitBranchName({ ...base, format: "username/identifier" })).toBe(
      "mrdiyorbekjuraev/vgf-2",
    );
    expect(gitBranchName({ ...base, format: "identifier" })).toBe("vgf-2");
  });

  it("slugs accents, punctuation and case", () => {
    expect(branchSlug("  Fix the Café bug!! (v2) ")).toBe("fix-the-cafe-bug-v2");
    expect(
      gitBranchName({ ...base, username: "Ada Lovelace", format: "username/identifier-title" }),
    ).toBe("ada-lovelace/vgf-2-afaasdf");
  });

  it("drops a prefix or title that slugs to nothing", () => {
    expect(gitBranchName({ ...base, username: null, format: "username/identifier-title" })).toBe(
      "vgf-2-afaasdf",
    );
    expect(gitBranchName({ ...base, title: "!!!", format: "identifier-title" })).toBe("vgf-2");
  });

  it("cuts long titles at a word", () => {
    const name = gitBranchName({
      ...base,
      title: "Make the inbox filter menu open inside the same menu on narrow phone screens",
      format: "identifier-title",
    });
    expect(name).toBe("vgf-2-make-the-inbox-filter-menu-open-inside-the-same");
    expect(name.endsWith("-")).toBe(false);
  });
});
