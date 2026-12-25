/**
 * One saved view (V6): its name opens the view menu, its body lists what the filter matches,
 * and quick filters from the details panel stay in the URL until saved or reset.
 */
import { PROJECT_HEALTH, type SyncedView, type ViewCondition } from "@clyra/domain";
import { type ReactNode, useMemo } from "react";
import {
  useInitiatives,
  useLabels,
  useProjects,
  useTeamMembers,
  useTeams,
  useUsers,
  useView,
} from "#/features/issues/index.ts";
import { PageHeader } from "#/shared/components/page-header.tsx";
import { FavoriteButton } from "#/shared/lib/favorite-slot.tsx";
import { useMe } from "#/shared/lib/use-me.ts";
import { useCurrentWorkspace } from "#/shared/lib/use-workspace.ts";
import { MetaRow } from "../components/details-panel.tsx";
import { ViewInitiatives } from "../components/view-initiatives.tsx";
import { ViewIssues } from "../components/view-issues.tsx";
import { ViewMenu } from "../components/view-menu.tsx";
import { ViewProjects } from "../components/view-projects.tsx";
import { canEditView } from "../model/permissions.ts";
import { scopeLabel } from "../model/sections.ts";
import { decodeFilter, encodeFilter, toggleQuickFilter } from "../model/temp-filter.ts";

const FIELD_LABELS: Record<string, string> = {
  assignee: "Assignee",
  label: "Label",
  project: "Project",
  lead: "Lead",
  team: "Team",
  initiative: "Initiative",
  health: "Health",
};

export function ViewPage({
  viewId,
  f,
  onFilterChange,
  edit = false,
  onEditDone,
  tabs,
}: {
  viewId: string;
  /** Open the editor on arrival (`?edit`, a new team tab). */
  edit?: boolean;
  onEditDone?: () => void;
  /** A team tab shows the team's tab row under the header. */
  tabs?: (view: SyncedView) => ReactNode;
  /** The temporary filter from the URL, encoded. */
  f?: string;
  onFilterChange: (f: string | undefined) => void;
}) {
  const workspace = useCurrentWorkspace();
  const me = useMe();
  const view = useView(workspace.id, viewId);
  const teams = useTeams(workspace.id);
  const users = useUsers(workspace.id);
  const labels = useLabels(workspace.id);
  const projects = useProjects(workspace.id);
  const initiatives = useInitiatives(workspace.id);
  const teamMembers = useTeamMembers(view?.teamId ?? undefined);
  const kind = view?.kind ?? "issue";
  const temp = useMemo(() => decodeFilter(kind, f), [kind, f]);

  if (!view)
    return (
      <div className="flex min-h-0 flex-1 flex-col">
        <PageHeader>
          <h1 className="font-medium">View not found</h1>
        </PageHeader>
        <p className="p-6 text-sm text-muted-foreground">
          It was deleted, or it isn't shared with you.
        </p>
      </div>
    );

  const canEdit = canEditView(view, { id: me.user.id, role: workspace.role, teamMembers });
  const owner = users.find((u) => u.id === view.ownerId);
  const nameOf = (field: string, value: string): string => {
    if (value === "none") return "None";
    if (value === "me") return "Me";
    const found =
      field === "assignee" || field === "lead"
        ? users.find((u) => u.id === value)?.name
        : field === "label"
          ? labels.find((l) => l.id === value)?.name
          : field === "project"
            ? projects.find((p) => p.id === value)?.name
            : field === "team"
              ? teams.find((t) => t.id === value)?.name
              : field === "initiative"
                ? initiatives.find((i) => i.id === value)?.name
                : field === "health"
                  ? PROJECT_HEALTH.find((h) => h.id === value)?.name
                  : undefined;
    return found ?? value;
  };
  const describe = (index: number) => {
    const c = temp.children[index] as ViewCondition | undefined;
    if (c?.kind !== "set") return "Filter";
    const label = FIELD_LABELS[c.field] ?? c.field;
    const values = c.values.map((v) => nameOf(c.field, v)).join(", ");
    return `${label} ${c.op === "isNot" ? "is not" : "is"} ${values}`;
  };

  const props = {
    view,
    temp,
    setTemp: (next: typeof temp | null) => onFilterChange(next ? encodeFilter(next) : undefined),
    canEdit,
    describe,
    meta: {
      workspaceKey: workspace.urlKey,
      onQuickFilter: (field: string, value: string) =>
        onFilterChange(encodeFilter(toggleQuickFilter(temp, field, value))),
      node: (
        <>
          {view.description && <p className="mb-2 text-sm">{view.description}</p>}
          <MetaRow label="Owner">{owner?.name ?? "No owner"}</MetaRow>
          <MetaRow label="Shared with">{scopeLabel(view, teams)}</MetaRow>
        </>
      ),
    },
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PageHeader>
        <ViewMenu view={view} canEdit={canEdit} startEditing={edit} onEditDone={onEditDone} />
        <FavoriteButton target={{ kind: "view", viewId: view.id }} />
      </PageHeader>
      {tabs && (
        <div className="flex h-11 shrink-0 items-center border-b px-3 md:px-6">{tabs(view)}</div>
      )}
      {view.kind === "issue" ? (
        <ViewIssues key={view.id} {...props} />
      ) : view.kind === "project" ? (
        <ViewProjects key={view.id} {...props} />
      ) : (
        <ViewInitiatives key={view.id} {...props} />
      )}
    </div>
  );
}
