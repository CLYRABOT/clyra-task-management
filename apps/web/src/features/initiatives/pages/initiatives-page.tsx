import { initiativeDescendants, initiativeProjectIds, type SyncedInitiative } from "@clyra/domain";
import { Button } from "@clyra/ui/components/button";
import { cn } from "@clyra/ui/lib/utils";
import { Link } from "@tanstack/react-router";
import { ChevronRight, Plus, Target } from "lucide-react";
import { useMemo, useState } from "react";
import {
  type InitiativeLinks,
  useInitiativeLinks,
  useInitiatives,
  useProjectProgress,
  useUsers,
} from "#/features/issues/index.ts";
import { formatPlanned } from "#/features/projects/index.ts";
import { PageHeader } from "#/shared/components/page-header.tsx";
import { UserAvatar } from "#/shared/components/user-avatar.tsx";
import { useCurrentWorkspace } from "#/shared/lib/use-workspace.ts";
import {
  INITIATIVE_TABS,
  InitiativeIcon,
  InitiativeStatusIcon,
  type InitiativeTab,
  statusLabel,
  sumProgress,
} from "../components/initiative-bits.tsx";
import { openCreateInitiative } from "../ui-store.ts";

type Row = {
  key: string;
  initiative: SyncedInitiative;
  depth: number;
  /** Outside the tab, shown (dimmed) because something under it is in it. */
  dimmed: boolean;
  hasChildren: boolean;
};

/**
 * The flattened tree for a tab. An initiative with several parents shows under each. A parent
 * outside the tab still shows, dimmed, when something under it is in the tab.
 */
function treeRows(
  initiatives: SyncedInitiative[],
  links: InitiativeLinks,
  tab: InitiativeTab,
  collapsed: Set<string>,
): Row[] {
  const statuses = new Set<string>(INITIATIVE_TABS.find((t) => t.id === tab)?.statuses);
  const byId = new Map(initiatives.map((i) => [i.id, i]));
  const order = new Map(initiatives.map((i, n) => [i.id, n]));
  const matches = (id: string) => statuses.has(byId.get(id)?.status ?? "");
  const relevant = (id: string) =>
    matches(id) || [...initiativeDescendants(links.graph, id)].some(matches);
  const kids = (id: string) =>
    (links.graph.children.get(id) ?? [])
      .filter((c) => byId.has(c))
      .sort((a, b) => (order.get(a) ?? 0) - (order.get(b) ?? 0));
  const rows: Row[] = [];
  const walk = (id: string, depth: number, path: string) => {
    const initiative = byId.get(id);
    if (!initiative || !relevant(id)) return;
    const key = `${path}/${id}`;
    const children = kids(id).filter(relevant);
    rows.push({ key, initiative, depth, dimmed: !matches(id), hasChildren: children.length > 0 });
    if (collapsed.has(key)) return;
    for (const c of children) walk(c, depth + 1, key);
  };
  for (const i of initiatives)
    if ((links.graph.parents.get(i.id) ?? []).every((p) => !byId.has(p))) walk(i.id, 0, "");
  return rows;
}

export function InitiativesPage({ tab }: { tab: InitiativeTab }) {
  const workspace = useCurrentWorkspace();
  const initiatives = useInitiatives(workspace.id);
  const links = useInitiativeLinks(workspace.id);
  const progress = useProjectProgress(workspace.id);
  const users = useUsers(workspace.id);
  const userById = useMemo(() => new Map(users.map((u) => [u.id, u])), [users]);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const rows = useMemo(
    () => treeRows(initiatives, links, tab, collapsed),
    [initiatives, links, tab, collapsed],
  );
  const toggle = (key: string) =>
    setCollapsed((c) => {
      const next = new Set(c);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PageHeader
        actions={
          initiatives.length > 0 && (
            <Button
              size="xs"
              variant="outline"
              className="h-7 gap-1.5"
              onClick={() => openCreateInitiative()}
            >
              <Plus className="size-3.5" aria-hidden="true" />
              New initiative
            </Button>
          )
        }
      >
        <h1 className="font-medium">Initiatives</h1>
      </PageHeader>

      {initiatives.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-4 p-8 text-center">
          <div className="flex size-12 items-center justify-center rounded-xl border bg-subtle shadow-xs">
            <Target className="size-5 text-muted-foreground" aria-hidden="true" />
          </div>
          <div className="max-w-sm">
            <h2 className="text-sm font-semibold">Initiatives</h2>
            <p className="mt-1.5 text-[13px] text-muted-foreground">
              Initiatives group projects around a company goal, so you can follow how the work
              behind it is going. Nest them to break a big goal into smaller ones.
            </p>
          </div>
          <Button size="sm" className="h-8" onClick={() => openCreateInitiative()}>
            Create new initiative
          </Button>
        </div>
      ) : (
        <>
          <nav aria-label="Initiative status" className="flex gap-1 border-b px-4 py-2 md:px-6">
            {INITIATIVE_TABS.map((t) => (
              <Link
                key={t.id}
                to="/$workspace/initiatives"
                params={{ workspace: workspace.urlKey }}
                search={{ tab: t.id }}
                aria-current={t.id === tab ? "page" : undefined}
                className={cn(
                  "rounded-md px-2.5 py-1 text-[13px] font-medium text-muted-foreground transition-colors hover:bg-accent/60 hover:text-foreground",
                  t.id === tab && "bg-accent text-foreground",
                )}
              >
                {t.label}
              </Link>
            ))}
          </nav>
          <div className="min-h-0 flex-1 overflow-y-auto">
            <div className="sticky top-0 z-10 hidden h-9 items-center gap-4 border-b bg-background pr-6 pl-9 text-[12px] text-muted-foreground md:flex">
              <span className="flex-1">Name</span>
              <span className="w-20">Projects</span>
              <span className="w-20">Progress</span>
              <span className="w-12">Owner</span>
              <span className="w-24">Target date</span>
              <span className="w-28">Status</span>
            </div>
            {rows.length === 0 ? (
              <p className="px-6 py-10 text-center text-[13px] text-muted-foreground">
                No {INITIATIVE_TABS.find((t) => t.id === tab)?.label.toLowerCase()} initiatives
              </p>
            ) : (
              <ul aria-label="Initiatives">
                {rows.map((row) => {
                  const projectIds = initiativeProjectIds(
                    links.graph,
                    links.projects,
                    row.initiative.id,
                  );
                  const owner = row.initiative.ownerId
                    ? userById.get(row.initiative.ownerId)
                    : undefined;
                  return (
                    <InitiativeRow
                      key={row.key}
                      row={row}
                      projects={projectIds.size}
                      ratio={sumProgress(projectIds, progress).ratio}
                      owner={owner}
                      collapsed={collapsed.has(row.key)}
                      onToggle={() => toggle(row.key)}
                      workspaceKey={workspace.urlKey}
                    />
                  );
                })}
              </ul>
            )}
          </div>
        </>
      )}
    </div>
  );
}

function InitiativeRow({
  row,
  projects,
  ratio,
  owner,
  collapsed,
  onToggle,
  workspaceKey,
}: {
  row: Row;
  projects: number;
  ratio: number;
  owner: { name: string; image: string | null } | undefined;
  collapsed: boolean;
  onToggle: () => void;
  workspaceKey: string;
}) {
  const { initiative } = row;
  return (
    <li className={cn("flex h-11 items-center border-b", row.dimmed && "opacity-50")}>
      <span
        className="flex shrink-0 justify-end pr-1 pl-1.5 md:pl-3.5"
        style={{ width: `calc(2.25rem + ${row.depth * 1.25}rem)` }}
      >
        {row.hasChildren && (
          <button
            type="button"
            aria-label={`${collapsed ? "Expand" : "Collapse"} ${initiative.name}`}
            aria-expanded={!collapsed}
            onClick={onToggle}
            className="flex size-5 items-center justify-center rounded text-muted-foreground hover:bg-accent hover:text-foreground"
          >
            <ChevronRight
              className={cn("size-3.5 transition-transform", !collapsed && "rotate-90")}
              aria-hidden="true"
            />
          </button>
        )}
      </span>
      <Link
        to="/$workspace/initiative/$initiativeId"
        params={{ workspace: workspaceKey, initiativeId: initiative.id }}
        className="flex h-full min-w-0 flex-1 items-center gap-4 pr-4 text-[13px] outline-none hover:bg-accent/40 focus-visible:bg-accent/40 md:pr-6"
      >
        <span className="flex min-w-0 flex-1 items-center gap-2.5">
          <InitiativeIcon initiative={initiative} />
          <span className="truncate font-medium">{initiative.name}</span>
          {initiative.summary && (
            <span className="hidden truncate text-muted-foreground lg:inline">
              {initiative.summary}
            </span>
          )}
        </span>
        <span className="hidden w-20 text-muted-foreground md:block">{projects || "—"}</span>
        <span className="hidden w-20 text-muted-foreground md:block">
          {projects ? `${Math.round(ratio * 100)}%` : "—"}
        </span>
        <span className="hidden w-12 md:block">
          {owner ? (
            <UserAvatar name={owner.name} image={owner.image} className="size-5" />
          ) : (
            <span className="text-muted-foreground">—</span>
          )}
        </span>
        <span className="hidden w-24 truncate text-muted-foreground md:block">
          {initiative.targetDate && initiative.targetDateResolution
            ? formatPlanned({
                date: initiative.targetDate,
                resolution: initiative.targetDateResolution,
              })
            : "—"}
        </span>
        <span className="flex w-28 items-center gap-2">
          <InitiativeStatusIcon status={initiative.status} progress={ratio} />
          <span className="truncate text-muted-foreground">{statusLabel(initiative.status)}</span>
        </span>
      </Link>
    </li>
  );
}
