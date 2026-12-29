/**
 * What the inbox filter menu and tabs need from the replica: each notification's facet values,
 * the options per facet with their counts, the predicate the list filters by, and the unread
 * count per tab.
 */
import {
  isNotificationVisible,
  PRIORITIES,
  type SyncedDocument,
  type SyncedInitiative,
  type SyncedIssue,
  type SyncedNotification,
  type SyncedProject,
  type SyncedTeam,
  WORKFLOW_STATE_TYPES,
} from "@clyra/domain";
import { FileText, SquareUser, Target } from "lucide-react";
import { useMemo } from "react";
import { ProjectIcon, TeamIcon, useIssueLookups } from "#/features/issues/index.ts";
import { PriorityIcon, WorkflowStateIcon } from "#/shared/components/status-icon.tsx";
import { UserAvatar } from "#/shared/components/user-avatar.tsx";
import {
  type FacetValues,
  facetCounts,
  facetValues,
  INBOX_FACETS,
  type InboxFacet,
  type InboxFacts,
  type InboxFilters,
  type InboxTab,
  inboxTabOf,
  matchesFilters,
  SYSTEM_ACTOR,
  TYPE_OPTIONS,
} from "../model/filters.ts";
import { type InboxSubject, subjectOf } from "../model/rows.ts";
import type { FacetOption } from "./inbox-filter-menu.tsx";

const STATUS_LABELS: Record<(typeof WORKFLOW_STATE_TYPES)[number], string> = {
  triage: "Triage",
  backlog: "Backlog",
  unstarted: "Todo",
  started: "In progress",
  completed: "Done",
  canceled: "Canceled",
};

const NO_FACTS: InboxFacts = { teamId: null, projectId: null, priority: null, statusType: null };

export function useInboxFacets({
  workspaceId,
  notifications,
  filters,
  tab,
  showSnoozed,
  now,
  exists,
  issueById,
  projects,
  initiatives,
  documents,
  myTeams,
}: {
  workspaceId: string;
  notifications: readonly SyncedNotification[];
  filters: InboxFilters;
  tab: InboxTab | null;
  showSnoozed: boolean;
  now: number;
  exists: (s: InboxSubject) => boolean;
  issueById: Map<string, SyncedIssue>;
  projects: SyncedProject[];
  initiatives: SyncedInitiative[];
  documents: SyncedDocument[];
  myTeams: SyncedTeam[];
}) {
  const lookups = useIssueLookups(workspaceId);

  // Facet values per notification, computed once per change of the replica.
  const valuesById = useMemo(() => {
    const documentById = new Map(documents.map((d) => [d.id, d]));
    const factsOf = (s: InboxSubject): InboxFacts => {
      if (s.kind === "issue") {
        const issue = issueById.get(s.id);
        if (!issue) return NO_FACTS;
        return {
          teamId: issue.teamId,
          projectId: issue.projectId,
          priority: issue.priority,
          statusType: lookups.states.get(issue.stateId)?.type ?? null,
        };
      }
      if (s.kind === "document") {
        const doc = documentById.get(s.id);
        return { ...NO_FACTS, teamId: doc?.teamId ?? null, projectId: doc?.projectId ?? null };
      }
      return NO_FACTS;
    };
    const out = new Map<string, { key: string; values: FacetValues }>();
    for (const n of notifications) {
      const s = subjectOf(n);
      if (!s) continue;
      out.set(n.id, { key: `${s.kind}:${s.id}`, values: facetValues(n, factsOf(s)) });
    }
    return out;
  }, [notifications, issueById, documents, lookups.states]);

  const { counts, tabUnread, present } = useMemo(() => {
    const entries: { key: string; values: FacetValues }[] = [];
    const unread: Record<InboxTab, Set<string>> = { priority: new Set(), other: new Set() };
    const present = Object.fromEntries(INBOX_FACETS.map((f) => [f, new Set<string>()])) as Record<
      InboxFacet,
      Set<string>
    >;
    for (const n of notifications) {
      const entry = valuesById.get(n.id);
      const s = subjectOf(n);
      if (!entry || !s || !exists(s)) continue;
      const visible = isNotificationVisible(n, now);
      if (visible && !n.readAt) unread[inboxTabOf(n.type)].add(entry.key);
      if (!visible && !showSnoozed) continue;
      if (tab && inboxTabOf(n.type) !== tab) continue;
      entries.push(entry);
      for (const f of INBOX_FACETS) {
        const v = entry.values[f];
        if (v !== null) present[f].add(v);
      }
    }
    return {
      counts: facetCounts(entries, filters),
      tabUnread: { priority: unread.priority.size, other: unread.other.size },
      present,
    };
  }, [notifications, valuesById, exists, now, showSnoozed, tab, filters]);

  const options = useMemo((): Record<InboxFacet, FacetOption[]> => {
    // Options that have notifications, plus any still selected so they can be cleared.
    const offered = (facet: InboxFacet, value: string) =>
      present[facet].has(value) || (filters[facet]?.includes(value) ?? false);
    const users = [...present.from]
      .filter((id) => id !== SYSTEM_ACTOR)
      .map((id) => lookups.users.get(id))
      .filter((u) => u !== undefined)
      .sort((a, b) => a.name.localeCompare(b.name));
    const myTeamIds = myTeams.map((t) => t.id);
    const otherTeams = [...lookups.teams.values()].filter(
      (t) => !myTeamIds.includes(t.id) && offered("team", t.id),
    );
    return {
      type: TYPE_OPTIONS.filter((o) => offered("type", o.value)).map((o) => ({
        value: o.value,
        label: o.label,
      })),
      from: [
        ...users.map((u) => ({
          value: u.id,
          label: u.name,
          icon: <UserAvatar id={u.id} name={u.name} image={u.image} className="size-4" />,
        })),
        ...(offered("from", SYSTEM_ACTOR) ? [{ value: SYSTEM_ACTOR, label: "Clyra" }] : []),
      ],
      team: [
        ...(myTeamIds.length
          ? [
              {
                value: "__mine",
                label: "All my teams",
                values: myTeamIds,
                icon: <SquareUser aria-hidden="true" />,
              },
            ]
          : []),
        ...myTeams.map((t) => ({
          value: t.id,
          label: t.name,
          icon: <TeamIcon team={t} className="size-4" />,
        })),
        ...otherTeams.map((t, i) => ({
          value: t.id,
          label: t.name,
          icon: <TeamIcon team={t} className="size-4" />,
          ...(i === 0 ? { heading: "Other teams" } : {}),
        })),
      ],
      project: projects
        .filter((p) => offered("project", p.id))
        .map((p) => ({ value: p.id, label: p.name, icon: <ProjectIcon project={p} /> })),
      document: documents
        .filter((d) => offered("document", d.id))
        .map((d) => ({
          value: d.id,
          label: d.title || "Untitled",
          icon: <FileText aria-hidden="true" />,
        })),
      initiative: initiatives
        .filter((i) => offered("initiative", i.id))
        .map((i) => ({ value: i.id, label: i.name, icon: <Target aria-hidden="true" /> })),
      priority: PRIORITIES.map((p) => ({
        value: String(p.value),
        label: p.label,
        icon: <PriorityIcon level={p.value} />,
      })),
      statusType: WORKFLOW_STATE_TYPES.map((t) => ({
        value: t,
        label: STATUS_LABELS[t],
        icon: <WorkflowStateIcon type={t} color="currentColor" />,
      })),
    };
  }, [present, filters, lookups, myTeams, projects, documents, initiatives]);

  const match = useMemo(() => {
    const active = INBOX_FACETS.some((f) => (filters[f]?.length ?? 0) > 0);
    if (!active) return undefined;
    return (n: SyncedNotification) => {
      const entry = valuesById.get(n.id);
      return entry ? matchesFilters(entry.values, filters) : false;
    };
  }, [filters, valuesById]);

  return { options, counts, match, tabUnread };
}
