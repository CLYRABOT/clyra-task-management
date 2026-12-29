import { describe, expect, it } from "vitest";
import {
  commentThreadIds,
  isEmptyDoc,
  jsonToMarkdown,
  mentionedUserIds,
  parseDocJSON,
  stripCommentThreads,
} from "../../../index.ts";

const ada = "0198a1b2-0000-7000-8000-000000000001";
const paragraph = (...content: object[]) => ({
  type: "doc",
  content: [{ type: "paragraph", content }],
});
const text = (t: string, marks?: object[]) => ({ type: "text", text: t, ...(marks && { marks }) });

/** "Ping @Ada and @Ada": the same person mentioned twice. */
const aCommentMentioningAdaTwice = () =>
  parseDocJSON(
    paragraph(text("Ping "), { type: "mention", attrs: { id: ada, label: "Ada" } }, text(" and "), {
      type: "mention",
      attrs: { id: ada, label: "Ada" },
    }),
  );

/** "Ship **on Friday**", with "on Friday" anchoring a comment thread. */
const thread = "0198a1b2-0000-7000-8000-000000000003";
const aDocWithACommentAnchor = () =>
  parseDocJSON(
    paragraph(
      text("Ship "),
      text("on Friday", [{ type: "commentThread", attrs: { threadId: thread } }, { type: "bold" }]),
    ),
  );

/** "See [Q3 [plan]]": a link to a document. */
const aDocLinkingADocument = () =>
  parseDocJSON(
    paragraph(text("See "), {
      type: "documentMention",
      attrs: {
        id: "0198a1b2-0000-7000-8000-000000000002",
        label: "Q3 [plan]",
        href: "/acme/document/q3-abc",
      },
    }),
  );

describe("Rich text: comment and description documents", () => {
  describe("validation", () => {
    it.each([
      ["an unknown node", { type: "doc", content: [{ type: "script" }] }],
      ["text directly in the document", { type: "doc", content: [text("loose text")] }],
      ["a node that isn't a document", { type: "paragraph" }],
      ["something that isn't JSON content", "x".repeat(10)],
    ])("refuses %s", (_case, doc) => {
      expect(() => parseDocJSON(doc)).toThrow();
    });
  });

  describe("mentions", () => {
    it("finds each mentioned person once", () => {
      expect(mentionedUserIds(aCommentMentioningAdaTwice())).toEqual([ada]);
    });

    it("writes mentions as @name in markdown", () => {
      expect(jsonToMarkdown(aCommentMentioningAdaTwice())).toBe("Ping @Ada and @Ada");
    });

    it("doesn't count a link to a document as a user mention", () => {
      expect(mentionedUserIds(aDocLinkingADocument())).toEqual([]);
    });

    it("keeps a document link as a markdown link, with its label escaped", () => {
      expect(jsonToMarkdown(aDocLinkingADocument())).toBe(
        "See [Q3 \\[plan\\]](/acme/document/q3-abc)",
      );
    });
  });

  describe("emptiness", () => {
    it("counts a document with a mention as not empty", () => {
      expect(isEmptyDoc(aCommentMentioningAdaTwice())).toBe(false);
    });

    it("counts an empty paragraph as empty", () => {
      expect(isEmptyDoc(parseDocJSON({ type: "doc", content: [{ type: "paragraph" }] }))).toBe(
        true,
      );
    });

    it("counts a paragraph of only spaces as empty", () => {
      expect(isEmptyDoc(parseDocJSON(paragraph(text("  "))))).toBe(true);
    });
  });

  describe("comment anchors", () => {
    it("finds the comment threads anchored in a document", () => {
      expect(commentThreadIds(aDocWithACommentAnchor())).toEqual([thread]);
    });

    it("keeps only the anchored text, with its other marks, in markdown", () => {
      expect(jsonToMarkdown(aDocWithACommentAnchor())).toBe("Ship **on Friday**");
    });

    it("strips the anchors and leaves the text as it was", () => {
      const stripped = stripCommentThreads(aDocWithACommentAnchor());
      expect(commentThreadIds(stripped)).toEqual([]);
      expect(jsonToMarkdown(stripped)).toBe("Ship **on Friday**");
    });
  });
});
