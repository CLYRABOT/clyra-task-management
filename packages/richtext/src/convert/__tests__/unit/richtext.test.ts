import { getSchema } from "@tiptap/core";
import { prosemirrorJSONToYDoc } from "@tiptap/y-tiptap";
import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import {
  commentThreadIds,
  editorExtensions,
  FRAGMENT,
  isEmptyDoc,
  jsonToMarkdown,
  markdownToYUpdate,
  mentionedUserIds,
  parseDocJSON,
  parseRichDocName,
  richDocName,
  stripCommentThreads,
  yStateToMarkdown,
} from "../../../index.ts";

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

  it("round-trips checklists, highlight, images, math and code", () => {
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
    expect(yStateToMarkdown(markdownToYUpdate(md))).toBe(md);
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

  it("keeps blank lines inside code blocks", () => {
    const md = "```\na\n\n\nb\n```";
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
    expect(parseRichDocName(`document:${id}:body`)).toEqual({
      kind: "document",
      id,
      field: "body",
    });
    for (const bad of [
      "issue:x:description",
      `issue:${id}:title`,
      `document:${id}:description`,
      `issue:${id}:body`,
      `team:${id}:description`,
      `issue:${id}:description:extra`,
    ])
      expect(parseRichDocName(bad)).toBeNull();
  });

  it("comment anchors keep only the text in markdown and can be stripped", () => {
    const t = "0198a1b2-0000-7000-8000-000000000003";
    const parsed = parseDocJSON({
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [
            { type: "text", text: "Ship " },
            {
              type: "text",
              text: "on Friday",
              marks: [{ type: "commentThread", attrs: { threadId: t } }, { type: "bold" }],
            },
          ],
        },
      ],
    });
    expect(commentThreadIds(parsed)).toEqual([t]);
    expect(jsonToMarkdown(parsed)).toBe("Ship **on Friday**");
    const stripped = stripCommentThreads(parsed);
    expect(commentThreadIds(stripped)).toEqual([]);
    expect(jsonToMarkdown(stripped)).toBe("Ship **on Friday**");
  });

  it("document mentions keep their link in markdown and aren't user mentions", () => {
    const id = "0198a1b2-0000-7000-8000-000000000002";
    const parsed = parseDocJSON({
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [
            { type: "text", text: "See " },
            {
              type: "documentMention",
              attrs: { id, label: "Q3 [plan]", href: "/acme/document/q3-abc" },
            },
          ],
        },
      ],
    });
    expect(mentionedUserIds(parsed)).toEqual([]);
    expect(jsonToMarkdown(parsed)).toBe("See [Q3 \\[plan\\]](/acme/document/q3-abc)");
  });

  it("comment documents: validated against the schema, mentions extracted, emptiness", () => {
    const ada = "0198a1b2-0000-7000-8000-000000000001";
    const doc = {
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [
            { type: "text", text: "Ping " },
            { type: "mention", attrs: { id: ada, label: "Ada" } },
            { type: "text", text: " and " },
            { type: "mention", attrs: { id: ada, label: "Ada" } },
          ],
        },
      ],
    };
    const parsed = parseDocJSON(doc);
    expect(mentionedUserIds(parsed)).toEqual([ada]);
    expect(jsonToMarkdown(parsed)).toBe("Ping @Ada and @Ada");
    expect(isEmptyDoc(parsed)).toBe(false);
    expect(isEmptyDoc(parseDocJSON({ type: "doc", content: [{ type: "paragraph" }] }))).toBe(true);
    expect(
      isEmptyDoc(
        parseDocJSON({
          type: "doc",
          content: [{ type: "paragraph", content: [{ type: "text", text: "  " }] }],
        }),
      ),
    ).toBe(true);
    // Unknown nodes, bad nesting and non-documents are refused.
    expect(() => parseDocJSON({ type: "doc", content: [{ type: "script" }] })).toThrow();
    expect(() =>
      parseDocJSON({ type: "doc", content: [{ type: "text", text: "loose text" }] }),
    ).toThrow();
    expect(() => parseDocJSON({ type: "paragraph" })).toThrow();
    expect(() => parseDocJSON("x".repeat(10))).toThrow();
  });
});
