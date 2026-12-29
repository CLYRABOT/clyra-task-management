import type { SyncedIssue, SyncedTeam } from "@clyra/domain";
import { describe, expect, it } from "vitest";
import {
  looksLikeIdentifier,
  parseAppLink,
  searchByName,
  searchIssues,
} from "../../editor/entity-search.ts";

const team = (id: string, key: string) => ({ id, key, name: key }) as SyncedTeam;
const issue = (teamId: string, number: number, title: string, updatedAt = "2026-01-01") =>
  ({ id: `${teamId}-${number}`, teamId, number, title, updatedAt }) as SyncedIssue;

describe("entity search", () => {
  const teams = [team("t1", "ENG"), team("t2", "VGF")];
  const byId = new Map(teams.map((t) => [t.id, t]));
  const issues = [
    issue("t1", 12, "Fix login"),
    issue("t1", 1, "Ship docs"),
    issue("t2", 2, "Engine upgrade", "2026-03-01"),
  ];

  it("matches identifiers first, then title words", () => {
    expect(searchIssues(issues, byId, "eng", 5).map((r) => r.identifier)).toEqual([
      "ENG-1",
      "ENG-12",
      "VGF-2",
    ]);
    expect(searchIssues(issues, byId, "eng-1", 5).map((r) => r.identifier)).toEqual([
      "ENG-1",
      "ENG-12",
    ]);
    expect(searchIssues(issues, byId, "login", 5).map((r) => r.identifier)).toEqual(["ENG-12"]);
    expect(searchIssues(issues, byId, "", 5)).toEqual([]);
  });

  it("ranks names by prefix, then word, then substring", () => {
    const items = [{ name: "Mobile app" }, { name: "App store" }, { name: "Happy path" }];
    expect(searchByName(items, "app", 5).map((i) => i.name)).toEqual([
      "App store",
      "Mobile app",
      "Happy path",
    ]);
  });

  it("knows when a query reads like an identifier", () => {
    expect(looksLikeIdentifier("vg", teams)).toBe(true);
    expect(looksLikeIdentifier("eng-4", teams)).toBe(true);
    expect(looksLikeIdentifier("en-4", teams)).toBe(false);
    expect(looksLikeIdentifier("ada", teams)).toBe(false);
  });

  it("reads links into the workspace and nothing else", () => {
    const o = "https://clyra.test";
    expect(parseAppLink(`${o}/acme/document/plan-0123456789ab`, o, "acme")).toEqual({
      kind: "document",
      shortId: "0123456789ab",
    });
    expect(parseAppLink("/acme/issue/eng-12", o, "acme")).toEqual({
      kind: "issue",
      identifier: "ENG-12",
    });
    const id = "01890a5d-ac96-774b-bcce-b302099a8057";
    expect(parseAppLink(`${o}/acme/project/${id}/issues`, o, "acme")).toEqual({
      kind: "project",
      id,
    });
    expect(parseAppLink(`${o}/acme/initiative/${id}`, o, "acme")).toEqual({
      kind: "initiative",
      id,
    });
    expect(parseAppLink(`${o}/other/issue/ENG-1`, o, "acme")).toBeNull();
    expect(parseAppLink(`https://evil.test/acme/issue/ENG-1`, o, "acme")).toBeNull();
    expect(parseAppLink(`${o}/acme/project/nope`, o, "acme")).toBeNull();
    expect(parseAppLink("not a url at all %%", o, "acme")).toBeNull();
  });
});
