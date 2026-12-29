import { describe, expect, it } from "vitest";
import { highlightChanges, keptBlocks } from "../../model/version-diff.ts";

const p = (text: string, marks?: { type: string; attrs?: Record<string, unknown> }[]) => ({
  type: "paragraph",
  content: [{ type: "text", text, ...(marks ? { marks } : {}) }],
});
const doc = (...content: ReturnType<typeof p>[]) => ({ type: "doc", content });

describe("version diff", () => {
  it("matches unchanged blocks in order", () => {
    expect(keptBlocks(doc(p("a"), p("b"), p("c")), doc(p("a"), p("x"), p("c")))).toEqual([
      true,
      false,
      true,
    ]);
  });

  it("ignores comment anchors when comparing", () => {
    const anchored = p("a", [{ type: "commentThread", attrs: { threadId: "t" } }]);
    expect(keptBlocks(doc(p("a")), doc(anchored))).toEqual([true]);
  });

  it("highlights what changed and counts blocks added since", () => {
    const {
      doc: out,
      changed,
      addedSince,
    } = highlightChanges(doc(p("a"), p("old")), doc(p("a"), p("new"), p("more")));
    expect(changed).toBe(1);
    expect(addedSince).toBe(2);
    expect(out.content?.[0]?.content?.[0]?.marks).toBeUndefined();
    expect(out.content?.[1]?.content?.[0]?.marks).toEqual([{ type: "highlight" }]);
  });
});
