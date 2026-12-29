import type { SyncedDocument } from "@clyra/domain";
import { describe, expect, it } from "vitest";
import { inPlace } from "../../components/container-documents.tsx";

const base = {
  parentId: null,
  teamId: null,
  projectId: null,
  initiativeId: null,
  issueId: null,
} as const;

describe("inPlace", () => {
  it("matches top-level documents of the same container only", () => {
    const top = { ...base, container: "project", projectId: "p1" } as unknown as SyncedDocument;
    const page = { ...top, parentId: "x" } as SyncedDocument;
    expect(inPlace(top, { container: "project", projectId: "p1" })).toBe(true);
    expect(inPlace(top, { container: "project", projectId: "p2" })).toBe(false);
    expect(inPlace(top, { container: "team", teamId: "p1" })).toBe(false);
    expect(inPlace(page, { container: "project", projectId: "p1" })).toBe(false);
  });
});
