import { describe, expect, it } from "vitest";
import {
  exportFiles,
  normalizePath,
  planImport,
  rewriteImages,
  safeFileName,
  splitTitle,
  withImageUrls,
} from "../../model/markdown-io.ts";

describe("markdown import", () => {
  it("takes a leading heading as the title, else the file name", () => {
    expect(splitTitle("# Plan\n\nBody", "file")).toEqual({ title: "Plan", body: "Body" });
    expect(splitTitle("Body only", "file")).toEqual({ title: "file", body: "Body only" });
    expect(splitTitle("## Sub\ntext", "file").title).toBe("file");
  });

  it("nests folders as pages and merges Title.md with its Title/ folder", () => {
    const plan = planImport([
      { path: "Guide.md", text: "# Guide\nIntro" },
      { path: "Guide/Setup.md", text: "Steps" },
      { path: "Guide/Extra/Note.md", text: "n" },
      { path: "__MACOSX/Guide/._Setup.md", text: "junk" },
      { path: ".DS_Store", text: "" },
    ]);
    expect(plan.pages).toEqual([
      { key: "Guide", parent: null, title: "Guide", markdown: "Intro" },
      { key: "Guide/Extra", parent: "Guide", title: "Extra", markdown: "" },
      { key: "Guide/Setup", parent: "Guide", title: "Setup", markdown: "Steps" },
      { key: "Guide/Extra/Note", parent: "Guide/Extra", title: "Note", markdown: "n" },
    ]);
  });

  it("moves pages deeper than five levels up to the fifth and reports them", () => {
    const plan = planImport([{ path: "a/b/c/d/e/f/g.md", text: "deep" }]);
    const parentOf = Object.fromEntries(plan.pages.map((p) => [p.key, p.parent]));
    expect(parentOf["a/b/c/d/e"]).toBe("a/b/c/d");
    expect(parentOf["a/b/c/d/e/f"]).toBe("a/b/c/d");
    expect(parentOf["a/b/c/d/e/f/g"]).toBe("a/b/c/d");
    expect(plan.movedUp).toEqual(["f", "g"]);
  });

  it("uploads archive images and points relative references at them", () => {
    const files = [
      { path: "docs/Page.md", text: '![Logo](img/logo%20big.png "x") ![web](https://a.b/c.png)' },
      { path: "docs/img/logo big.png", bytes: new Uint8Array([1]) },
    ];
    const plan = planImport(files);
    expect([...plan.images.keys()]).toEqual(["docs/img/logo big.png"]);
    const [, page] = withImageUrls(plan, files, (p) =>
      p === "docs/img/logo big.png" ? "/uploads/abc.png" : undefined,
    );
    expect(page?.markdown).toBe('![Logo](/uploads/abc.png "x") ![web](https://a.b/c.png)');
    expect(rewriteImages("![a](../x.png)", "a/b", () => undefined)).toBe("![a](../x.png)");
  });

  it("normalizes paths", () => {
    expect(normalizePath("\\a/./b/../c")).toBe("a/c");
  });
});

describe("markdown export", () => {
  it("writes Title.md with sub-pages in a Title/ folder, de-duplicating names", () => {
    const files = exportFiles(
      [
        { id: "r", title: "Guide: v2", parentId: null, sortOrder: 0 },
        { id: "a", title: "Setup", parentId: "r", sortOrder: 1 },
        { id: "b", title: "setup", parentId: "r", sortOrder: 2 },
        { id: "c", title: "", parentId: "a", sortOrder: 0 },
      ],
      "r",
      (id) => (id === "r" ? "Intro" : ""),
    );
    expect(files.map((f) => f.path)).toEqual([
      "Guide v2.md",
      "Guide v2/Setup.md",
      "Guide v2/Setup/Untitled.md",
      "Guide v2/setup (2).md",
    ]);
    expect(files[0]?.text).toBe("# Guide: v2\n\nIntro\n");
    expect(safeFileName("  ...  ")).toBe("Untitled");
  });

  it("round-trips through import", () => {
    const files = exportFiles(
      [
        { id: "r", title: "Root", parentId: null, sortOrder: 0 },
        { id: "a", title: "Child", parentId: "r", sortOrder: 0 },
      ],
      "r",
      (id) => `body ${id}`,
    );
    const plan = planImport(files);
    expect(plan.pages.map((p) => [p.title, p.parent, p.markdown])).toEqual([
      ["Root", null, "body r"],
      ["Child", "Root", "body a"],
    ]);
  });
});
