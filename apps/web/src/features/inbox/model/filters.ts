/**
 * Inbox tabs and filters. Priority holds what asks something of you (assignments, mentions,
 * replies, SLA warnings, urgent issues, shares); Other holds the rest. Filters work like Linear's:
 * OR within one facet, AND across facets. Pure, so the menu counts and the list agree.
 */
import type { NotificationType } from "@clyra/domain";

export const INBOX_TABS = ["priority", "other"] as const;
export type InboxTab = (typeof INBOX_TABS)[number];

const PRIORITY_TYPES: ReadonlySet<NotificationType> = new Set<NotificationType>([
  "issue_assigned",
  "issue_mentioned",
  "issue_comment_reply",
  "issue_priority_urgent",
  "issue_sla_high_risk",
  "issue_sla_breached",
  "document_mentioned",
  "document_comment_reply",
  "document_shared",
]);

export function inboxTabOf(type: NotificationType): InboxTab {
  return PRIORITY_TYPES.has(type) ? "priority" : "other";
}

export const INBOX_FACETS = [
  "type",
  "from",
  "team",
  "project",
  "document",
  "initiative",
  "priority",
  "statusType",
] as const;
export type InboxFacet = (typeof INBOX_FACETS)[number];
export type InboxFilters = Partial<Record<InboxFacet, string[]>>;

export const FACET_LABELS: Record<InboxFacet, string> = {
  type: "Notification type",
  from: "From",
  team: "Team",
  project: "Project",
  document: "Document",
  initiative: "Initiative",
  priority: "Issue priority",
  statusType: "Issue status type",
};

/** The "Notification type" options: types people think of as one kind of news share a value. */
export const TYPE_OPTIONS: { value: string; label: string; types: NotificationType[] }[] = [
  { value: "assignments", label: "Assignments", types: ["issue_assigned"] },
  { value: "mentions", label: "Mentions", types: ["issue_mentioned", "document_mentioned"] },
  {
    value: "comments",
    label: "Comments and replies",
    types: ["issue_comment", "issue_comment_reply", "document_comment", "document_comment_reply"],
  },
  { value: "status", label: "Status changes", types: ["issue_status", "team_issue_done"] },
  { value: "urgent", label: "Marked urgent", types: ["issue_priority_urgent"] },
  { value: "added", label: "New team issues", types: ["team_issue_added"] },
  {
    value: "updates",
    label: "Project and initiative updates",
    types: ["project_update", "initiative_update"],
  },
  { value: "documents", label: "Document changes", types: ["document_shared", "document_changed"] },
  { value: "sla", label: "SLA", types: ["issue_sla_high_risk", "issue_sla_breached"] },
  { value: "reminders", label: "Reminders", types: ["reminder"] },
];

const TYPE_VALUE = new Map<NotificationType, string>(
  TYPE_OPTIONS.flatMap((o) => o.types.map((t) => [t, o.value] as const)),
);

/** Value used for notifications without a person behind them (SLA, reminders). */
export const SYSTEM_ACTOR = "clyra";

/** What the subject is, looked up by the caller (an issue's team, project, priority, status). */
export type InboxFacts = {
  teamId: string | null;
  projectId: string | null;
  priority: number | null;
  statusType: string | null;
};

export type FacetValues = Record<InboxFacet, string | null>;

export function facetValues(
  n: {
    type: NotificationType;
    actorId: string | null;
    projectId: string | null;
    documentId: string | null;
    initiativeId: string | null;
  },
  facts: InboxFacts,
): FacetValues {
  return {
    type: TYPE_VALUE.get(n.type) ?? null,
    from: n.actorId ?? SYSTEM_ACTOR,
    team: facts.teamId,
    project: n.projectId ?? facts.projectId,
    document: n.documentId,
    initiative: n.initiativeId,
    priority: facts.priority === null ? null : String(facts.priority),
    statusType: facts.statusType,
  };
}

export function hasFilters(filters: InboxFilters): boolean {
  return INBOX_FACETS.some((f) => (filters[f]?.length ?? 0) > 0);
}

/** Whether the values pass every facet's filter (except `skip`, for that facet's own counts). */
export function matchesFilters(
  values: FacetValues,
  filters: InboxFilters,
  skip?: InboxFacet,
): boolean {
  for (const facet of INBOX_FACETS) {
    if (facet === skip) continue;
    const wanted = filters[facet];
    if (!wanted?.length) continue;
    const value = values[facet];
    if (value === null || !wanted.includes(value)) return false;
  }
  return true;
}

/**
 * Per facet value, how many inbox rows (distinct subjects) it would show with the other facets'
 * filters applied: the counts beside each option in the filter menu.
 */
export function facetCounts(
  entries: readonly { key: string; values: FacetValues }[],
  filters: InboxFilters,
): Record<InboxFacet, Map<string, number>> {
  const sets = Object.fromEntries(
    INBOX_FACETS.map((f) => [f, new Map<string, Set<string>>()]),
  ) as Record<InboxFacet, Map<string, Set<string>>>;
  for (const e of entries) {
    for (const facet of INBOX_FACETS) {
      const value = e.values[facet];
      if (value === null || !matchesFilters(e.values, filters, facet)) continue;
      const set = sets[facet].get(value);
      if (set) set.add(e.key);
      else sets[facet].set(value, new Set([e.key]));
    }
  }
  return Object.fromEntries(
    INBOX_FACETS.map((f) => [f, new Map([...sets[f]].map(([v, s]) => [v, s.size]))]),
  ) as Record<InboxFacet, Map<string, number>>;
}

/** Adds or removes one value from a facet; an emptied facet is dropped. */
export function toggleFilter(
  filters: InboxFilters,
  facet: InboxFacet,
  value: string,
): InboxFilters {
  const current = filters[facet] ?? [];
  const next = current.includes(value) ? current.filter((v) => v !== value) : [...current, value];
  return setFacet(filters, facet, next);
}

export function setFacet(filters: InboxFilters, facet: InboxFacet, values: string[]): InboxFilters {
  const out = { ...filters };
  if (values.length) out[facet] = values;
  else delete out[facet];
  return out;
}
