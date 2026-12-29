import { getSchema } from "@tiptap/core";
import { prosemirrorJSONToYDoc } from "@tiptap/y-tiptap";
import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { editorExtensions, FRAGMENT, markdownToYUpdate, yStateToMarkdown } from "../../../index.ts";

/** Markdown stored as a Yjs document and read back. */
const roundTrip = (md: string) => yStateToMarkdown(markdownToYUpdate(md));

describe("Rich text: markdown and the collaborative document", () => {
  describe("round trips", () => {
    it("keeps common markdown unchanged", () => {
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
      expect(roundTrip(md)).toBe(md);
    });

    it("keeps checklists, highlights, images, math and tables unchanged", () => {
      const md = [
        "- [ ] todo",
        "- [x] done",
        "",
        "==marked== and $x^2$",
        "",
        "![shot](/api/v1/attachments/abc/shot.png)",
        "",
        "$$\nE = mc^2\n$$",
        "",
        "| a   | b   |",
        "| --- | --- |",
        "| 1   | 2   |",
      ].join("\n");
      expect(roundTrip(md)).toBe(md);
    });

    it("keeps blank lines inside code blocks", () => {
      const md = "```\na\n\n\nb\n```";
      expect(roundTrip(md)).toBe(md);
    });
  });

  it("writes callouts, collapsibles, attachments and emoji as portable markdown", () => {
    const schema = getSchema(editorExtensions());
    const text = (t: string) => ({ type: "text", text: t });
    const doc = prosemirrorJSONToYDoc(
      schema,
      {
        type: "doc",
        content: [
          {
            type: "callout",
            attrs: { kind: "warning" },
            content: [{ type: "paragraph", content: [text("Careful")] }],
          },
          {
            type: "details",
            content: [
              { type: "detailsSummary", content: [text("More")] },
              {
                type: "detailsContent",
                content: [{ type: "paragraph", content: [text("Hidden")] }],
              },
            ],
          },
          {
            type: "fileAttachment",
            attrs: { href: "/api/v1/attachments/1/log.txt", name: "log.txt" },
          },
          { type: "paragraph", content: [text("hi "), { type: "emoji", attrs: { name: "tada" } }] },
        ],
      },
      FRAGMENT,
    );
    expect(yStateToMarkdown(Y.encodeStateAsUpdate(doc))).toBe(
      [
        "> [!WARNING]",
        "> Careful",
        "",
        "<details>",
        "<summary>More</summary>",
        "",
        "Hidden",
        "</details>",
        "",
        "[log.txt](/api/v1/attachments/1/log.txt)",
        "",
        "hi 🎉",
      ].join("\n"),
    );
  });

  describe("seeding a document from an existing description", () => {
    it("seeds an empty description as an empty document", () => {
      expect(roundTrip("")).toBe("");
    });

    // Descriptions written before the editor existed are plain text.
    it("brings a plain-text description back unchanged", () => {
      expect(roundTrip("It fails about once in twenty runs.")).toBe(
        "It fails about once in twenty runs.",
      );
    });

    it("writes into the fragment the editor binds to", () => {
      const doc = new Y.Doc();
      Y.applyUpdate(doc, markdownToYUpdate("hello"));
      expect(doc.getXmlFragment(FRAGMENT).length).toBe(1);
    });
  });

  it("merges concurrent edits made from the same seed", () => {
    // Given two replicas that start from one stored state, and each appends a paragraph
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
    // When they exchange updates
    Y.applyUpdate(a, Y.encodeStateAsUpdate(b));
    Y.applyUpdate(b, Y.encodeStateAsUpdate(a));
    // Then both hold the same document with everyone's text
    const out = yStateToMarkdown(Y.encodeStateAsUpdate(a));
    expect(out).toBe(yStateToMarkdown(Y.encodeStateAsUpdate(b)));
    expect(out).toContain("first");
    expect(out).toContain("from a");
    expect(out).toContain("from b");
  });
});
