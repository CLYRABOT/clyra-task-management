import type { SyncedTeam, SyncedView } from "@clyra/domain";
import { EMPTY_VIEW_FILTER } from "@clyra/domain";
import { describe, expect, it } from "vitest";
import { scopeLabel, sectionCount, viewSections } from "../../model/sections.ts";

const team = (id: string, name: string) => ({ id, name }) as SyncedTeam;
let n = 0;
const view = (over: Partial<SyncedView>): SyncedView => ({
  id: `v${++n}`,
  workspaceId: "w",
  kind: "issue",
  scope: "workspace",
  teamId: null,
  ownerId: "me",
  creatorId: "me",
  name: `View ${n}`,
  description: null,
  icon: null,
  color: null,
  filter: EMPTY_VIEW_FILTER,
  display: {},
  sortOrder: n,
  contextual: false,
  deletedAt: null,
  createdAt: "",
  updatedAt: "",
  ...over,
});

describe("viewSections", () => {
  const eng = team("eng", "Engineering");
  const des = team("des", "Design");
  const views = [
    view({ name: "Shared" }),
    view({ scope: "team", teamId: "eng" }),
    view({ scope: "team", teamId: "hidden" }),
    view({ scope: "personal" }),
    view({ scope: "personal", ownerId: "someone" }),
    view({ kind: "project" }),
    view({ deletedAt: "2026-01-01" }),
  ];

  it("groups by scope, drops hidden teams, other kinds and deleted views", () => {
    const s = viewSections(views, [eng, des], "issue", { viewerId: "me" });
    expect(s.workspace.map((v) => v.name)).toEqual(["Shared"]);
    expect(s.teams.map((t) => t.team.id)).toEqual(["eng"]);
    expect(s.personal).toHaveLength(1);
    expect(sectionCount(s)).toBe(3);
  });

  it("narrows to one team, keeping it even when empty", () => {
    expect(viewSections(views, [eng, des], "issue", { viewerId: "me", teamId: "des" })).toEqual({
      workspace: [],
      teams: [{ team: des, views: [] }],
      personal: [],
    });
  });

  it("labels the scope", () => {
    expect(scopeLabel(views[1] as SyncedView, [eng])).toBe("Engineering");
    expect(scopeLabel(views[3] as SyncedView, [eng])).toBe("Personal");
  });
});
