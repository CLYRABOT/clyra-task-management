/** How the Views page groups saved views: workspace, then each team, then the viewer's own. */
import type { SyncedTeam, SyncedView, ViewKind } from "@clyra/domain";

export const VIEW_TABS = [
  { id: "issues", label: "Issues", kind: "issue" },
  { id: "projects", label: "Projects", kind: "project" },
  { id: "initiatives", label: "Initiatives", kind: "initiative" },
  { id: "dashboards", label: "Dashboards", kind: null },
] as const satisfies readonly { id: string; label: string; kind: ViewKind | null }[];
export type ViewTab = (typeof VIEW_TABS)[number]["id"];

export type ViewSections = {
  workspace: SyncedView[];
  teams: { team: SyncedTeam; views: SyncedView[] }[];
  personal: SyncedView[];
};

const byOrder = (a: SyncedView, b: SyncedView) =>
  a.sortOrder - b.sortOrder || a.name.localeCompare(b.name);

/**
 * Splits `views` into the page's sections. Team views whose team isn't in `teams` (not visible
 * any more) are left out; `teamId` narrows to one team's page, which shows only its views.
 */
export function viewSections(
  views: readonly SyncedView[],
  teams: readonly SyncedTeam[],
  kind: ViewKind,
  opts: { viewerId: string; teamId?: string | null },
): ViewSections {
  // Team tabs (contextual views) live on their team's issues page, not in these lists.
  const mine = views.filter((v) => v.kind === kind && !v.deletedAt && !v.contextual).sort(byOrder);
  const teamViews = (teamId: string) =>
    mine.filter((v) => v.scope === "team" && v.teamId === teamId);
  if (opts.teamId) {
    const team = teams.find((t) => t.id === opts.teamId);
    return {
      workspace: [],
      teams: team ? [{ team, views: teamViews(team.id) }] : [],
      personal: [],
    };
  }
  return {
    workspace: mine.filter((v) => v.scope === "workspace"),
    teams: teams
      .map((team) => ({ team, views: teamViews(team.id) }))
      .filter((s) => s.views.length > 0),
    personal: mine.filter((v) => v.scope === "personal" && v.ownerId === opts.viewerId),
  };
}

export const sectionCount = (s: ViewSections) =>
  s.workspace.length + s.personal.length + s.teams.reduce((n, t) => n + t.views.length, 0);

/** The scope label a row shows. */
export function scopeLabel(view: SyncedView, teams: readonly SyncedTeam[]) {
  if (view.scope === "personal") return "Personal";
  if (view.scope === "workspace") return "Workspace";
  return teams.find((t) => t.id === view.teamId)?.name ?? "Team";
}
