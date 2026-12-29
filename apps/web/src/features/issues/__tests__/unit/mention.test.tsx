import type { SyncedDocument } from "@clyra/domain";
import { describe, expect, it } from "vitest";
import { choiceNode, searchDocuments } from "../../editor/mention.tsx";

const doc = (id: string, title: string, updatedAt: string, deletedAt: string | null = null) =>
  ({ id, title, updatedAt, deletedAt }) as SyncedDocument;

describe("document suggestions", () => {
  it("puts title-prefix matches first, then the latest edited, and skips deleted ones", () => {
    const docs = [
      doc("a", "Team roadmap", "2026-01-03"),
      doc("b", "Roadmap 2027", "2026-01-01"),
      doc("c", "Roadmap old", "2026-01-05", "2026-01-06"),
      doc("d", "Notes", "2026-01-09"),
    ];
    expect(searchDocuments(docs, "road").map((d) => d.id)).toEqual(["b", "a"]);
    expect(searchDocuments(docs, "", 2).map((d) => d.id)).toEqual(["d", "a"]);
  });
});

describe("picked mentions", () => {
  it("become a person, a document or an entity chip", () => {
    expect(choiceNode({ kind: "user", id: "u1", label: "Ada" })).toEqual({
      type: "mention",
      attrs: { id: "u1", label: "Ada" },
    });
    expect(
      choiceNode({ kind: "document", id: "d1", label: "Plan", href: "/a/document/p" }),
    ).toEqual({
      type: "documentMention",
      attrs: { id: "d1", label: "Plan", href: "/a/document/p" },
    });
    expect(choiceNode({ kind: "issue", id: "i1", label: "ENG-1", href: "/a/issue/ENG-1" })).toEqual(
      {
        type: "entityMention",
        attrs: { kind: "issue", id: "i1", label: "ENG-1", href: "/a/issue/ENG-1" },
      },
    );
  });
});
