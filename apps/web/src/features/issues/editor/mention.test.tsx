import type { SyncedDocument } from "@clyra/domain";
import { describe, expect, it } from "vitest";
import { searchDocuments } from "./mention.tsx";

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
