/**
 * The initiatives list for the current view: joins the synced rows the list needs into facts,
 * then filters, sorts and groups them. The page renders what this returns.
 */
import type {
  SyncedInitiative,
  SyncedProject,
  SyncedProjectLabel,
  SyncedTeam,
  SyncedUser,
} from "@clyra/domain";
import { useMemo, useState } from "react";
import {
  type InitiativeLinks,
  useInitiativeLinks,
  useInitiatives,
  useLatestInitiativeUpdates,
  useProjectLabels,
  useProjectProgress,
  useProjects,
  useTeams,
  useUsers,
} from "#/features/issues/index.ts";
import { useMe } from "#/shared/lib/use-me.ts";
import { buildInitiativeFacts, type InitiativeFacts } from "../model/facts.ts";
import { buildListView, type ListView } from "../model/rows.ts";
import { type InitiativeTab, tabStatuses } from "../model/view-config.ts";
import { type InitiativesView, useInitiativesView } from "../store/view-store.ts";

/** Names and rows the cells, menus and group headings look things up in. */
export type InitiativeLookups = {
  userById: Map<string, SyncedUser>;
  teamById: Map<string, SyncedTeam>;
  labelById: Map<string, SyncedProjectLabel>;
  projectById: Map<string, SyncedProject>;
  users: SyncedUser[];
  teams: SyncedTeam[];
  labels: SyncedProjectLabel[];
  viewerId: string;
};

export type InitiativeList = {
  initiatives: SyncedInitiative[];
  facts: InitiativeFacts[];
  /** The facts of the initiatives in the current tab, before filters (for menu counts). */
  tabFacts: InitiativeFacts[];
  links: InitiativeLinks;
  view: InitiativesView;
  list: ListView;
  lookups: InitiativeLookups;
  collapsed: ReadonlySet<string>;
  toggleCollapsed: (key: string) => void;
};

/** `override` shows a saved view's filter and display instead of the list's own (V6). */
export function useInitiativeList(
  workspaceId: string,
  tab: InitiativeTab,
  override?: InitiativesView,
): InitiativeList {
  const me = useMe();
  const initiatives = useInitiatives(workspaceId);
  const links = useInitiativeLinks(workspaceId);
  const projects = useProjects(workspaceId);
  const progress = useProjectProgress(workspaceId);
  const latestUpdates = useLatestInitiativeUpdates(workspaceId);
  const users = useUsers(workspaceId);
  const teams = useTeams(workspaceId);
  const labels = useProjectLabels(workspaceId);
  const stored = useInitiativesView(workspaceId);
  const view = override ?? stored;
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());

  const lookups = useMemo<InitiativeLookups>(
    () => ({
      userById: new Map(users.map((u) => [u.id, u])),
      teamById: new Map(teams.map((t) => [t.id, t])),
      labelById: new Map(labels.map((l) => [l.id, l])),
      projectById: new Map(projects.map((p) => [p.id, p])),
      users,
      teams,
      labels,
      viewerId: me.user.id,
    }),
    [users, teams, labels, projects, me.user.id],
  );

  const facts = useMemo(
    () =>
      buildInitiativeFacts({
        initiatives,
        graph: links.graph,
        projectLinks: links.projects,
        projects,
        latestUpdates,
        progress,
      }),
    [initiatives, links, projects, latestUpdates, progress],
  );

  const tabFacts = useMemo(() => {
    const statuses = new Set<string>(tabStatuses(tab));
    return facts.filter((f) => statuses.has(f.initiative.status));
  }, [facts, tab]);

  const list = useMemo(() => {
    const nameOf = (value: string) =>
      lookups.userById.get(value)?.name ??
      lookups.teamById.get(value)?.name ??
      lookups.labelById.get(value)?.name ??
      value;
    return buildListView({
      facts,
      graph: links.graph,
      tab,
      filter: view.filter,
      ordering: view.ordering,
      grouping: view.grouping,
      collapsed,
      ctx: { viewerId: lookups.viewerId, now: new Date() },
      nameOf,
    });
  }, [facts, links.graph, tab, view, collapsed, lookups]);

  const toggleCollapsed = (key: string) =>
    setCollapsed((c) => {
      const next = new Set(c);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  return { initiatives, facts, tabFacts, links, view, list, lookups, collapsed, toggleCollapsed };
}
