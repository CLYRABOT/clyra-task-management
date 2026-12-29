/**
 * Inbox rows: the viewer's notifications grouped by what they're about (one row per issue,
 * project or initiative, as in Linear), with the newest notification on top. Pure, so the list,
 * the badge and the tests agree.
 */
import { isNotificationVisible, type SyncedNotification } from "@clyra/domain";
import { type InboxTab, inboxTabOf } from "./filters.ts";

export type InboxSubject =
  | { kind: "issue"; id: string }
  | { kind: "project"; id: string }
  | { kind: "initiative"; id: string }
  | { kind: "document"; id: string };

export type InboxRow = {
  /** `issue:<id>` and so on: stable while new notifications arrive. */
  key: string;
  subject: InboxSubject;
  latest: SyncedNotification;
  /** Every notification folded into this row (actions apply to all of them). */
  ids: string[];
  unread: boolean;
  /** Set when the row is showing only because snoozed ones are shown. */
  snoozedUntil: string | null;
};

export type InboxOptions = {
  showSnoozed: boolean;
  unreadFirst: boolean;
  /** Only rows with something unread (the open row stays, so reading it doesn't drop it). */
  unreadOnly?: boolean;
  /** Priority or Other; null or left out: every notification. */
  tab?: InboxTab | null;
  /** The filter menu's facets, as a predicate. */
  match?: (n: SyncedNotification) => boolean;
  now: number;
  /** A row sorted as unread whatever its state (the open one, so reading it doesn't move it). */
  stickyKey?: string | undefined;
  /** Whether the subject is in the replica; rows about missing things are hidden. */
  exists: (subject: InboxSubject) => boolean;
};

export function subjectOf(n: SyncedNotification): InboxSubject | null {
  if (n.issueId) return { kind: "issue", id: n.issueId };
  if (n.projectId) return { kind: "project", id: n.projectId };
  if (n.initiativeId) return { kind: "initiative", id: n.initiativeId };
  if (n.documentId) return { kind: "document", id: n.documentId };
  return null;
}

export function buildInboxRows(
  notifications: readonly SyncedNotification[],
  opts: InboxOptions,
): InboxRow[] {
  const rows = new Map<string, InboxRow>();
  // Newest first, so the first notification seen for a subject is its latest.
  const sorted = [...notifications].sort(
    (a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id),
  );
  for (const n of sorted) {
    const showing = isNotificationVisible(n, opts.now);
    if (!showing && !opts.showSnoozed) continue;
    if (opts.tab && inboxTabOf(n.type) !== opts.tab) continue;
    if (opts.match && !opts.match(n)) continue;
    const subject = subjectOf(n);
    if (!subject || !opts.exists(subject)) continue;
    const key = `${subject.kind}:${subject.id}`;
    const row = rows.get(key);
    if (row) {
      row.ids.push(n.id);
      row.unread ||= !n.readAt;
      continue;
    }
    rows.set(key, {
      key,
      subject,
      latest: n,
      ids: [n.id],
      unread: !n.readAt,
      snoozedUntil: showing ? null : n.snoozedUntil,
    });
  }
  const list = opts.unreadOnly
    ? [...rows.values()].filter((r) => r.unread || r.key === opts.stickyKey)
    : [...rows.values()];
  if (opts.unreadFirst) {
    const unread = (r: InboxRow) => Number(r.unread || r.key === opts.stickyKey);
    list.sort((a, b) => unread(b) - unread(a));
  }
  return list;
}

/** Facts the row text needs, looked up by the caller from the replica. */
export type InboxLookups = {
  userName: (id: string | null) => string;
  stateName: (id: unknown) => string | null;
  teamName: (id: string | null) => string | null;
};

/** "Ada assigned you", "Ada changed the status to Done", … */
export function describeNotification(
  n: SyncedNotification,
  lookups: InboxLookups,
  teamId: string | null = null,
): string {
  const actor = n.actorId ? lookups.userName(n.actorId) : "Clyra";
  const toState = lookups.stateName(n.data.toStateId);
  switch (n.type) {
    case "issue_assigned":
      return `${actor} assigned the issue to you`;
    case "issue_mentioned":
      return n.commentId ? `${actor} mentioned you in a comment` : `${actor} mentioned you`;
    case "issue_comment":
      return `${actor} commented`;
    case "issue_comment_reply":
      return `${actor} replied in a thread`;
    case "issue_status":
      return toState ? `${actor} changed the status to ${toState}` : `${actor} changed the status`;
    case "issue_priority_urgent":
      return `${actor} marked the issue urgent`;
    case "team_issue_added": {
      const team = lookups.teamName(teamId);
      return team ? `${actor} added the issue to ${team}` : `${actor} added the issue`;
    }
    case "team_issue_done":
      return toState ? `${actor} marked the issue ${toState}` : `${actor} closed the issue`;
    case "project_update":
      return `${actor} posted a project update`;
    case "initiative_update":
      return `${actor} posted an initiative update`;
    case "reminder":
      return "Reminder";
    case "document_comment":
      return `${actor} commented`;
    case "document_comment_reply":
      return `${actor} replied in a thread`;
    case "document_mentioned":
      return `${actor} mentioned you`;
    case "document_shared":
      return `${actor} shared the document with you`;
    case "document_changed":
      return `${actor} edited the document`;
    case "issue_sla_high_risk":
      return "SLA at high risk";
    case "issue_sla_breached":
      return "SLA breached";
  }
}

const HOUR = 3_600_000;

/** Snooze presets, from `now` in the browser's time zone. */
export function snoozePresets(now: Date): { label: string; until: Date }[] {
  const at9 = (d: Date) => {
    const x = new Date(d);
    x.setHours(9, 0, 0, 0);
    return x;
  };
  const tomorrow = at9(new Date(now.getTime() + 24 * HOUR));
  const nextWeek = new Date(at9(now));
  // Next Monday (a week on if today is Monday).
  nextWeek.setDate(nextWeek.getDate() + ((8 - nextWeek.getDay()) % 7 || 7));
  return [
    { label: "In 1 hour", until: new Date(now.getTime() + HOUR) },
    { label: "In 3 hours", until: new Date(now.getTime() + 3 * HOUR) },
    { label: "Tomorrow", until: tomorrow },
    { label: "Next week", until: nextWeek },
  ];
}
