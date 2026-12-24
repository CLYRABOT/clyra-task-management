import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import {
  FRAGMENT,
  markdownToYUpdate,
  parseRichDocName,
  richDocName,
  yStateToMarkdown,
} from "./index.ts";

describe("rich text conversion", () => {
  it("round-trips common markdown through a Yjs document", () => {
    const md = [
      "# Login fails",
      "",
      "It fails about **once in twenty** runs. See [the log](https://example.com/log).",
      "",
      "- Chrome only",
      "- after `npm test`",
      "",
      "1. open the page",
      "2. sign in",
      "",
      "> quoted",
      "",
      "```ts",
      "const x = 1;",
      "```",
    ].join("\n");
    expect(yStateToMarkdown(markdownToYUpdate(md))).toBe(md);
  });

  it("seeds an empty description as an empty document", () => {
    expect(yStateToMarkdown(markdownToYUpdate(""))).toBe("");
    // Descriptions written before the editor existed are plain text: they come back unchanged.
    expect(yStateToMarkdown(markdownToYUpdate("It fails about once in twenty runs."))).toBe(
      "It fails about once in twenty runs.",
    );
  });

  it("writes into the fragment the editor binds to", () => {
    const doc = new Y.Doc();
    Y.applyUpdate(doc, markdownToYUpdate("hello"));
    expect(doc.getXmlFragment(FRAGMENT).length).toBe(1);
  });

  it("merges concurrent edits made from the same seed", () => {
    // Two replicas start from one stored state; each appends; both converge after exchanging.
    const seed = markdownToYUpdate("first");
    const a = new Y.Doc();
    const b = new Y.Doc();
    Y.applyUpdate(a, seed);
    Y.applyUpdate(b, seed);
    const para = (text: string) => {
      const p = new Y.XmlElement("paragraph");
      p.insert(0, [new Y.XmlText(text)]);
      return p;
    };
    a.getXmlFragment(FRAGMENT).push([para("from a")]);
    b.getXmlFragment(FRAGMENT).push([para("from b")]);
    Y.applyUpdate(a, Y.encodeStateAsUpdate(b));
    Y.applyUpdate(b, Y.encodeStateAsUpdate(a));
    const out = yStateToMarkdown(Y.encodeStateAsUpdate(a));
    expect(out).toBe(yStateToMarkdown(Y.encodeStateAsUpdate(b)));
    expect(out).toContain("first");
    expect(out).toContain("from a");
    expect(out).toContain("from b");
  });

  it("names documents and refuses anything else", () => {
    const id = "01937f6e-1111-7abc-8def-0123456789ab";
    expect(parseRichDocName(richDocName({ kind: "issue", id, field: "description" }))).toEqual({
      kind: "issue",
      id,
      field: "description",
    });
    for (const bad of [
      "issue:x:description",
      `issue:${id}:title`,
      `team:${id}:description`,
      `issue:${id}:description:extra`,
    ])
      expect(parseRichDocName(bad)).toBeNull();
  });
});
