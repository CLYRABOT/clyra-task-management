/**
 * An issue view's body (V6): the issues its filter matches across the teams you can see, in its
 * own display options, with the toolbar and the details panel.
 */
import {
  type IssueViewFilter,
  issueFilterFacts,
  issueIdentifier,
  matchesViewFilter,
  type SyncedIssue,
} from "@clyra/domain";
import { useMemo, useState } from "react";
import {
  applyDisplayFilters,
  DisplayMenu,
  IssueBoard,
  type IssueDisplay,
  IssueDisplayProvider,
  IssueList,
  parseDisplay,
  sortIssues,
  updateView,
  useIssueLookups,
  useIssues,
  useSubscribedIssueIds,
} from "#/features/issues/index.ts";
import { useMe } from "#/shared/lib/use-me.ts";
import { countBy } from "../model/counts.ts";
import { combineFilters } from "../model/temp-filter.ts";
import { type CountGroup, DetailsPanel } from "./details-panel.tsx";
import { TempFilterBar } from "./temp-filter-bar.tsx";
import type { ViewBodyProps } from "./view-body.ts";

type Layout = "list" | "board";
const layoutOf = (d: Record<string, unknown>): Layout => (d.layout === "board" ? "board" : "list");

export function ViewIssues({ view, temp, setTemp, canEdit, meta, describe }: ViewBodyProps) {
  const me = useMe();
  const lookups = useIssueLookups(view.workspaceId);
  const all = useIssues({ workspaceId: view.workspaceId });
  const subscribed = useSubscribedIssueIds(view.workspaceId);
  const saved = useMemo(
    () => ({ display: parseDisplay(view.display), layout: layoutOf(view.display) }),
    [view.display],
  );
  const [display, setDisplayState] = useState<IssueDisplay>(saved.display);
  const [layout, setLayout] = useState<Layout>(saved.layout);
  const displayChanged =
    layout !== saved.layout || JSON.stringify(display) !== JSON.stringify(saved.display);
  const override = useMemo(
    () => ({
      display,
      set: (p: Partial<IssueDisplay>) => setDisplayState((d) => ({ ...d, ...p })),
    }),
    [display],
  );

  const filter = useMemo(() => combineFilters(view.filter, temp), [view.filter, temp]);
  const matched = useMemo(() => {
    const ctx = { viewerId: me.user.id, now: new Date() };
    const factLookups = {
      stateType: (id: string) => lookups.states.get(id)?.type,
      labelIds: (id: string) => lookups.labelsByIssue.get(id)?.map((l) => l.id) ?? [],
      subscriberIds: (id: string) => (subscribed.has(id) ? [me.user.id] : []),
      identifier: (i: SyncedIssue) =>
        issueIdentifier(lookups.teams.get(i.teamId)?.key ?? "", i.number),
    };
    return all.filter((i) =>
      matchesViewFilter(filter as IssueViewFilter, issueFilterFacts(i, factLookups), ctx),
    );
  }, [all, filter, lookups, subscribed, me.user.id]);
  const issues = useMemo(
    () => sortIssues(applyDisplayFilters(matched, display), display, lookups.states),
    [matched, display, lookups.states],
  );

  const groups: CountGroup[] = useMemo(
    () => [
      {
        title: "Assignee",
        field: "assignee",
        rows: countBy(
          issues,
          (i) => (i.assigneeId ? [i.assigneeId] : []),
          (v) => lookups.users.get(v)?.name,
          "No assignee",
        ),
      },
      {
        title: "Labels",
        field: "label",
        rows: countBy(
          issues,
          (i) => lookups.labelsByIssue.get(i.id)?.map((l) => l.id) ?? [],
          (v) => [...lookups.labelsByIssue.values()].flat().find((l) => l.id === v)?.name,
          "No label",
        ),
      },
      {
        title: "Project",
        field: "project",
        rows: countBy(
          issues,
          (i) => (i.projectId ? [i.projectId] : []),
          (v) => lookups.projects.get(v)?.name,
          "No project",
        ),
      },
    ],
    [issues, lookups],
  );
  const isActive = (field: string, value: string) =>
    temp.children.some((c) => c.kind === "set" && c.field === field && c.values.includes(value));

  const reset = () => {
    setTemp(null);
    setDisplayState(saved.display);
    setLayout(saved.layout);
  };
  const save = async () => {
    await updateView(view.workspaceId, view.id, {
      filter: combineFilters(view.filter, temp),
      display: { ...display, layout },
    });
    setTemp(null);
  };

  const viewProps = {
    issues,
    lookups,
    workspaceKey: meta.workspaceKey,
    workspaceId: view.workspaceId,
  };

  return (
    <IssueDisplayProvider value={override}>
      <div className="flex h-11 shrink-0 items-center justify-end gap-1 border-b px-3 md:px-6">
        <span className="mr-auto text-[12px] text-muted-foreground tabular-nums">
          {issues.length} {issues.length === 1 ? "issue" : "issues"}
        </span>
        <DisplayMenu layout={layout} onLayoutChange={setLayout} />
      </div>
      <TempFilterBar
        temp={temp}
        displayChanged={displayChanged}
        describe={describe}
        onRemove={(i) => setTemp({ ...temp, children: temp.children.filter((_, j) => j !== i) })}
        onReset={reset}
        onSave={canEdit ? () => void save() : undefined}
      />
      <div className="flex min-h-0 flex-1">
        <div className="flex min-w-0 flex-1 flex-col">
          {issues.length === 0 ? (
            <p className="px-6 py-16 text-center text-sm text-muted-foreground">
              No issues match this view.
            </p>
          ) : layout === "board" ? (
            <IssueBoard {...viewProps} />
          ) : (
            <IssueList {...viewProps} />
          )}
        </div>
        <DetailsPanel
          meta={meta.node}
          groups={groups}
          isActive={isActive}
          onQuickFilter={meta.onQuickFilter}
        />
      </div>
    </IssueDisplayProvider>
  );
}
