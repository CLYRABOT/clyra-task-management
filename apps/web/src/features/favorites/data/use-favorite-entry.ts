/**
 * Resolves a stored favorite to what the sidebar draws: label, muted detail, icon and link.
 * Null when its target isn't in the replica (deleted, or no longer visible), so it's hidden.
 */
import { documentSlug, issueIdentifier, type SyncedFavorite, type ViewKind } from "@clyra/domain";
import type { LinkProps } from "@tanstack/react-router";
import { useMemo } from "react";
import {
  useCycle,
  useDocument,
  useInitiative,
  useIssue,
  useProject,
  useTeams,
  useView,
} from "#/features/issues/index.ts";
import { useCurrentWorkspace } from "#/shared/lib/use-workspace.ts";

export type FavoriteIconSpec =
  | { kind: "issue" }
  | { kind: "project"; icon: string | null; color: string | null }
  | { kind: "initiative"; icon: string | null; color: string | null }
  | { kind: "cycle" }
  | { kind: "team_issues"; view: string }
  | { kind: "page"; view: string }
  | { kind: "document"; icon: string | null }
  | { kind: "view"; viewKind: ViewKind; icon: string | null; color: string | null };

export type FavoriteEntry = {
  favorite: SyncedFavorite;
  label: string;
  detail?: string;
  icon: FavoriteIconSpec;
  link: Omit<LinkProps, "children">;
};

const TEAM_VIEW_LABELS: Record<string, string> = {
  all: "All issues",
  active: "Active issues",
  backlog: "Backlog",
};

const PAGE_LABELS: Record<string, string> = {
  my_issues: "My issues",
  projects: "Projects",
  initiatives: "Initiatives",
};

export function useFavoriteEntry(favorite: SyncedFavorite): FavoriteEntry | null {
  const workspace = useCurrentWorkspace();
  const teams = useTeams(workspace.id);
  const issue = useIssue(favorite.issueId);
  const project = useProject(favorite.projectId);
  const initiative = useInitiative(favorite.initiativeId);
  const cycle = useCycle(favorite.cycleId);
  const document = useDocument(workspace.id, favorite.documentId);
  const view = useView(workspace.id, favorite.viewId ?? "");
  const ws = workspace.urlKey;

  return useMemo((): FavoriteEntry | null => {
    const teamOf = (id: string | null | undefined) => teams.find((t) => t.id === id);
    switch (favorite.kind) {
      case "issue": {
        const team = teamOf(issue?.teamId);
        if (!issue || !team) return null;
        const identifier = issueIdentifier(team.key, issue.number);
        return {
          favorite,
          label: issue.title,
          detail: identifier,
          icon: { kind: "issue" },
          link: { to: "/$workspace/issue/$identifier", params: { workspace: ws, identifier } },
        };
      }
      case "project":
        if (!project) return null;
        return {
          favorite,
          label: project.name,
          icon: { kind: "project", icon: project.icon, color: project.color },
          link: {
            to: "/$workspace/project/$projectId",
            params: { workspace: ws, projectId: project.id },
          },
        };
      case "initiative":
        if (!initiative) return null;
        return {
          favorite,
          label: initiative.name,
          icon: { kind: "initiative", icon: initiative.icon, color: initiative.color },
          link: {
            to: "/$workspace/initiative/$initiativeId",
            params: { workspace: ws, initiativeId: initiative.id },
          },
        };
      case "cycle": {
        const team = teamOf(cycle?.teamId);
        if (!cycle || !team) return null;
        return {
          favorite,
          label: cycle.name || `Cycle ${cycle.number}`,
          detail: team.name,
          icon: { kind: "cycle" },
          link: {
            to: "/$workspace/team/$teamKey/cycle/$number",
            params: { workspace: ws, teamKey: team.key, number: String(cycle.number) },
          },
        };
      }
      case "team_issues": {
        const team = teamOf(favorite.teamId);
        const view = favorite.view ?? "all";
        if (!team) return null;
        return {
          favorite,
          label: TEAM_VIEW_LABELS[view] ?? "Issues",
          detail: team.name,
          icon: { kind: "team_issues", view },
          link: {
            to: "/$workspace/team/$teamKey/$view",
            params: { workspace: ws, teamKey: team.key, view },
          },
        };
      }
      // Documents show up here once they sync (Batch 4 DOC10).
      case "document":
        if (!document) return null;
        return {
          favorite,
          label: document.title || "Untitled",
          icon: { kind: "document", icon: document.icon },
          link: {
            to: "/$workspace/document/$slugId",
            params: { workspace: ws, slugId: documentSlug(document) },
          },
        };
      case "view": {
        if (!view) return null;
        const team = view.scope === "team" ? teamOf(view.teamId) : undefined;
        return {
          favorite,
          label: view.name,
          ...(team && { detail: team.name }),
          icon: { kind: "view", viewKind: view.kind, icon: view.icon, color: view.color },
          link:
            view.contextual && team
              ? {
                  to: "/$workspace/team/$teamKey/view/$viewId",
                  params: { workspace: ws, teamKey: team.key, viewId: view.id },
                }
              : { to: "/$workspace/view/$viewId", params: { workspace: ws, viewId: view.id } },
        };
      }
      case "page": {
        const view = favorite.view ?? "my_issues";
        if (view === "initiatives" && workspace.role === "guest") return null;
        const to =
          view === "projects"
            ? "/$workspace/projects"
            : view === "initiatives"
              ? "/$workspace/initiatives"
              : "/$workspace/my-issues";
        return {
          favorite,
          label: PAGE_LABELS[view] ?? view,
          icon: { kind: "page", view },
          link: { to, params: { workspace: ws } },
        };
      }
    }
  }, [favorite, issue, project, initiative, cycle, document, view, teams, ws, workspace.role]);
}
