/**
 * A project view's body (V6): the projects its filter matches, grouped as its display says
 * (none, status, lead or initiative), with the details panel.
 */
import {
  matchesViewFilter,
  PROJECT_HEALTH,
  PROJECT_STATUSES,
  type ProjectHealth,
  type ProjectViewFilter,
  projectFilterFacts,
  type SyncedProject,
} from "@clyra/domain";
import { Link } from "@tanstack/react-router";
import { useMemo } from "react";
import {
  ProjectIcon,
  ProjectStatusIcon,
  updateView,
  useInitiativeLinks,
  useInitiatives,
  useLatestProjectUpdates,
  useProjects,
  useTeams,
  useUsers,
} from "#/features/issues/index.ts";
import { HealthIcon } from "#/features/projects/index.ts";
import { UserAvatar } from "#/shared/components/user-avatar.tsx";
import { useMe } from "#/shared/lib/use-me.ts";
import { countBy } from "../model/counts.ts";
import { combineFilters } from "../model/temp-filter.ts";
import { type CountGroup, DetailsPanel } from "./details-panel.tsx";
import { TempFilterBar } from "./temp-filter-bar.tsx";
import type { ViewBodyProps } from "./view-body.ts";

const GROUPINGS = ["none", "status", "lead", "initiative"] as const;
type Grouping = (typeof GROUPINGS)[number];
const statusLabel = (s: string) => PROJECT_STATUSES.find((x) => x.id === s)?.label ?? s;
const healthName = (h: string) => PROJECT_HEALTH.find((x) => x.id === h)?.name;

export function ViewProjects({ view, temp, setTemp, canEdit, meta, describe }: ViewBodyProps) {
  const me = useMe();
  const ws = view.workspaceId;
  const projects = useProjects(ws);
  const latest = useLatestProjectUpdates(ws);
  const links = useInitiativeLinks(ws);
  const initiatives = useInitiatives(ws);
  const users = useUsers(ws);
  const teams = useTeams(ws);
  const userById = useMemo(() => new Map(users.map((u) => [u.id, u])), [users]);
  const initiativeById = useMemo(() => new Map(initiatives.map((i) => [i.id, i])), [initiatives]);
  const initiativesOf = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const l of links.projects)
      map.set(l.projectId, [...(map.get(l.projectId) ?? []), l.initiativeId]);
    return map;
  }, [links.projects]);
  const healthOf = (id: string): ProjectHealth | null => latest.get(id)?.health ?? null;
  const grouping: Grouping = (GROUPINGS as readonly string[]).includes(
    String(view.display.grouping),
  )
    ? (view.display.grouping as Grouping)
    : "none";

  const filter = useMemo(() => combineFilters(view.filter, temp), [view.filter, temp]);
  const matched = useMemo(() => {
    const ctx = { viewerId: me.user.id, now: new Date() };
    const lookups = {
      initiativeIds: (id: string) => initiativesOf.get(id) ?? [],
      health: (id: string) => latest.get(id)?.health ?? null,
    };
    return projects
      .filter((p) =>
        matchesViewFilter(filter as ProjectViewFilter, projectFilterFacts(p, lookups), ctx),
      )
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [projects, filter, initiativesOf, latest, me.user.id]);

  const sections = useMemo(() => {
    if (grouping === "none") return [{ key: "all", label: "", items: matched }];
    const keysOf = (p: SyncedProject): string[] =>
      grouping === "status"
        ? [p.status]
        : grouping === "lead"
          ? [p.leadId ?? "none"]
          : (initiativesOf.get(p.id) ?? ["none"]);
    const labelOf = (k: string) =>
      grouping === "status"
        ? statusLabel(k)
        : k === "none"
          ? grouping === "lead"
            ? "No lead"
            : "No initiative"
          : grouping === "lead"
            ? (userById.get(k)?.name ?? "Unknown")
            : (initiativeById.get(k)?.name ?? "Unknown");
    const map = new Map<string, SyncedProject[]>();
    for (const p of matched) for (const k of keysOf(p)) map.set(k, [...(map.get(k) ?? []), p]);
    return [...map.entries()]
      .map(([key, items]) => ({ key, label: labelOf(key), items }))
      .sort(
        (a, b) =>
          Number(a.key === "none") - Number(b.key === "none") || a.label.localeCompare(b.label),
      );
  }, [grouping, matched, initiativesOf, userById, initiativeById]);

  const groups: CountGroup[] = useMemo(
    () => [
      {
        title: "Lead",
        field: "lead",
        rows: countBy(
          matched,
          (p) => (p.leadId ? [p.leadId] : []),
          (v) => userById.get(v)?.name,
          "No lead",
        ),
      },
      {
        title: "Team",
        field: "team",
        rows: countBy(
          matched,
          (p) => p.teamIds,
          (v) => teams.find((t) => t.id === v)?.name,
          "No team",
        ),
      },
      {
        title: "Initiative",
        field: "initiative",
        rows: countBy(
          matched,
          (p) => initiativesOf.get(p.id) ?? [],
          (v) => initiativeById.get(v)?.name,
          "No initiative",
        ),
      },
      {
        title: "Health",
        field: "health",
        rows: countBy(
          matched,
          (p) => {
            const h = latest.get(p.id)?.health;
            return h ? [h] : [];
          },
          healthName,
          "No update",
        ),
      },
    ],
    [matched, userById, teams, initiativesOf, initiativeById, latest],
  );
  const isActive = (field: string, value: string) =>
    temp.children.some((c) => c.kind === "set" && c.field === field && c.values.includes(value));

  const save = async () => {
    await updateView(ws, view.id, { filter: combineFilters(view.filter, temp) });
    setTemp(null);
  };

  return (
    <>
      <div className="flex h-11 shrink-0 items-center border-b px-3 md:px-6">
        <span className="text-[12px] text-muted-foreground tabular-nums">
          {matched.length} {matched.length === 1 ? "project" : "projects"}
        </span>
      </div>
      <TempFilterBar
        temp={temp}
        describe={describe}
        onRemove={(i) => setTemp({ ...temp, children: temp.children.filter((_, j) => j !== i) })}
        onReset={() => setTemp(null)}
        onSave={canEdit ? () => void save() : undefined}
      />
      <div className="flex min-h-0 flex-1">
        <div className="min-h-0 min-w-0 flex-1 overflow-y-auto">
          {matched.length === 0 ? (
            <p className="px-6 py-16 text-center text-sm text-muted-foreground">
              No projects match this view.
            </p>
          ) : (
            sections.map((s) => (
              <section key={s.key} aria-label={s.label || "Projects"}>
                {s.label && (
                  <h2 className="sticky top-0 z-10 flex h-9 items-center gap-2 border-b bg-subtle px-3 text-[13px] font-medium md:px-6">
                    {s.label}
                    <span className="text-muted-foreground tabular-nums">{s.items.length}</span>
                  </h2>
                )}
                <ul>
                  {s.items.map((p) => {
                    const lead = p.leadId ? userById.get(p.leadId) : undefined;
                    const health = healthOf(p.id);
                    return (
                      <li
                        key={p.id}
                        className="relative flex h-11 items-center gap-3 border-b px-3 hover:bg-accent/40 md:px-6"
                      >
                        <ProjectIcon project={p} className="size-4" />
                        <Link
                          to="/$workspace/project/$projectId"
                          params={{ workspace: meta.workspaceKey, projectId: p.id }}
                          className="min-w-0 flex-1 truncate text-sm font-medium outline-none after:absolute after:inset-0 focus-visible:underline"
                        >
                          {p.name}
                        </Link>
                        {health && (
                          <span className="hidden items-center gap-1 text-[12px] text-muted-foreground sm:flex">
                            <HealthIcon health={health} />
                            {healthName(health)}
                          </span>
                        )}
                        <span className="hidden w-28 items-center gap-1.5 text-[12px] text-muted-foreground md:flex">
                          <ProjectStatusIcon status={p.status} className="size-3.5" />
                          {statusLabel(p.status)}
                        </span>
                        <span className="hidden w-20 text-[12px] text-muted-foreground tabular-nums md:block">
                          {p.targetDate ?? ""}
                        </span>
                        {lead ? (
                          <UserAvatar
                            id={lead.id}
                            name={lead.name}
                            image={lead.image}
                            className="size-5"
                          />
                        ) : (
                          <span className="size-5" />
                        )}
                      </li>
                    );
                  })}
                </ul>
              </section>
            ))
          )}
        </div>
        <DetailsPanel
          meta={meta.node}
          groups={groups}
          isActive={isActive}
          onQuickFilter={meta.onQuickFilter}
        />
      </div>
    </>
  );
}
