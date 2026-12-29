import { describe, expect, it } from "vitest";
import { branchSlug, gitBranchName } from "../../index.ts";

const vgf2 = { identifier: "VGF-2", title: "Afaasdf", username: "mrdiyorbekjuraev" };

describe("Git branch names for an issue", () => {
  it("builds username/identifier-title", () => {
    expect(gitBranchName({ ...vgf2, format: "username/identifier-title" })).toBe(
      "mrdiyorbekjuraev/vgf-2-afaasdf",
    );
  });

  it("builds identifier-title", () => {
    expect(gitBranchName({ ...vgf2, format: "identifier-title" })).toBe("vgf-2-afaasdf");
  });

  it("builds username/identifier", () => {
    expect(gitBranchName({ ...vgf2, format: "username/identifier" })).toBe(
      "mrdiyorbekjuraev/vgf-2",
    );
  });

  it("builds identifier alone", () => {
    expect(gitBranchName({ ...vgf2, format: "identifier" })).toBe("vgf-2");
  });

  it("lowercases the title and drops accents and punctuation", () => {
    expect(branchSlug("  Fix the Café bug!! (v2) ")).toBe("fix-the-cafe-bug-v2");
  });

  it("slugs a username with spaces and capitals", () => {
    const ada = { ...vgf2, username: "Ada Lovelace" };
    expect(gitBranchName({ ...ada, format: "username/identifier-title" })).toBe(
      "ada-lovelace/vgf-2-afaasdf",
    );
  });

  it("leaves out the username prefix when the person has no username", () => {
    const anonymous = { ...vgf2, username: null };
    expect(gitBranchName({ ...anonymous, format: "username/identifier-title" })).toBe(
      "vgf-2-afaasdf",
    );
  });

  it("leaves out a title made only of punctuation", () => {
    expect(gitBranchName({ ...vgf2, title: "!!!", format: "identifier-title" })).toBe("vgf-2");
  });

  it("cuts a long title at a word boundary, with no trailing dash", () => {
    const name = gitBranchName({
      ...vgf2,
      title: "Make the inbox filter menu open inside the same menu on narrow phone screens",
      format: "identifier-title",
    });
    expect(name).toBe("vgf-2-make-the-inbox-filter-menu-open-inside-the-same");
  });
});
