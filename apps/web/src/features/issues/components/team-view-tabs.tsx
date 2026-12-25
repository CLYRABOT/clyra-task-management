/**
 * A team's issue tabs: All issues · Active · Backlog, then the team's own tabs (contextual
 * views, V7), and "+" to add one. A new tab starts from what the page shows and opens its
 * editor to be named.
 */
import { EMPTY_VIEW_FILTER, type SyncedTeam, type ViewFilterGroup } from "@clyra/domain";
import { Button } from "@clyra/ui/components/button";
import { Link, useNavigate } from "@tanstack/react-router";
import { Plus } from "lucide-react";
import { useMemo } from "react";
import { createView, useViews } from "../data/views.ts";
import { type IssueLayout, VIEW_LABELS, VIEWS } from "../lib/view.ts";
import { pillTabClass } from "./toolbar.tsx";

export function TeamViewTabs({
  team,
  workspaceId,
  workspaceKey,
  current,
  layout,
  filter,
  canAdd,
}: {
  team: SyncedTeam;
  workspaceId: string;
  workspaceKey: string;
  /** A built-in tab, or a team tab's view id. */
  current: string;
  layout?: IssueLayout;
  /** What a new tab starts with (the page's team, tab and filters). */
  filter?: ViewFilterGroup;
  canAdd: boolean;
}) {
  const navigate = useNavigate();
  const views = useViews(workspaceId, "issue");
  const tabs = useMemo(
    () => views.filter((v) => v.contextual && v.teamId === team.id),
    [views, team.id],
  );

  const add = async () => {
    const view = await createView(workspaceId, {
      kind: "issue",
      name: "New view",
      filter: filter ?? {
        ...EMPTY_VIEW_FILTER,
        children: [{ kind: "set", field: "team", op: "is", values: [team.id] }],
      },
      display: layout ? { layout } : {},
      scope: "team",
      teamId: team.id,
      contextual: true,
    });
    await navigate({
      to: "/$workspace/team/$teamKey/view/$viewId",
      params: { workspace: workspaceKey, teamKey: team.key, viewId: view.id },
      search: { edit: true },
    });
  };

  return (
    <nav
      aria-label="Views"
      className="flex min-w-0 items-center gap-0.5 overflow-x-auto [scrollbar-width:none]"
    >
      {VIEWS.map((v) => (
        <Link
          key={v}
          to="/$workspace/team/$teamKey/$view"
          params={{ workspace: workspaceKey, teamKey: team.key, view: v }}
          search={layout ? { layout } : {}}
          aria-current={v === current ? "page" : undefined}
          className={pillTabClass(v === current)}
        >
          {VIEW_LABELS[v]}
        </Link>
      ))}
      {tabs.map((v) => (
        <Link
          key={v.id}
          to="/$workspace/team/$teamKey/view/$viewId"
          params={{ workspace: workspaceKey, teamKey: team.key, viewId: v.id }}
          aria-current={v.id === current ? "page" : undefined}
          className={pillTabClass(v.id === current)}
        >
          <span className="max-w-40 truncate">{v.name}</span>
        </Link>
      ))}
      {canAdd && (
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="New team view"
          title="New team view"
          className="size-7 shrink-0 text-muted-foreground"
          onClick={() => void add()}
        >
          <Plus className="size-3.5" aria-hidden="true" />
        </Button>
      )}
    </nav>
  );
}
