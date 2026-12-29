import { z } from "zod";

/**
 * Subscriptions and notification settings (ADR-0011). Subscribing is personal: only the
 * subscriber's client receives the row.
 */

export const subscriptionTargetSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("issue"), issueId: z.uuid() }),
  z.object({ kind: z.literal("project"), projectId: z.uuid() }),
  z.object({ kind: z.literal("initiative"), initiativeId: z.uuid() }),
  z.object({ kind: z.literal("document"), documentId: z.uuid() }),
]);
export type SubscriptionTarget = z.infer<typeof subscriptionTargetSchema>;

export const SUBSCRIPTION_REASONS = [
  "creator",
  "assignee",
  "mentioned",
  "commenter",
  "lead",
  "manual",
] as const;
export type SubscriptionReason = (typeof SUBSCRIPTION_REASONS)[number];

export const createSubscriptionSchema = z.object({
  id: z.uuid(),
  target: subscriptionTargetSchema,
});
export type CreateSubscriptionInput = z.input<typeof createSubscriptionSchema>;

/** Unsubscribing keeps the row (active: false) so auto-subscribe leaves it alone. */
export const updateSubscriptionSchema = z.object({ active: z.boolean() });
export type UpdateSubscriptionInput = z.input<typeof updateSubscriptionSchema>;

export type SyncedSubscription = {
  id: string;
  workspaceId: string;
  userId: string;
  issueId: string | null;
  projectId: string | null;
  initiativeId: string | null;
  documentId: string | null;
  reason: SubscriptionReason;
  active: boolean;
  createdAt: string;
  updatedAt: string;
};

export function subscriptionMatches(s: SyncedSubscription, target: SubscriptionTarget): boolean {
  switch (target.kind) {
    case "issue":
      return s.issueId === target.issueId;
    case "project":
      return s.projectId === target.projectId;
    case "initiative":
      return s.initiativeId === target.initiativeId;
    case "document":
      return s.documentId === target.documentId;
  }
}

export const createTeamNotificationSettingSchema = z.object({
  id: z.uuid(),
  teamId: z.uuid(),
  issueAdded: z.boolean().default(false),
  issueDone: z.boolean().default(false),
});
export type CreateTeamNotificationSettingInput = z.input<
  typeof createTeamNotificationSettingSchema
>;

export const updateTeamNotificationSettingSchema = z
  .object({ issueAdded: z.boolean().optional(), issueDone: z.boolean().optional() })
  .refine((v) => v.issueAdded !== undefined || v.issueDone !== undefined, "Nothing to change");
export type UpdateTeamNotificationSettingInput = z.input<
  typeof updateTeamNotificationSettingSchema
>;

export type SyncedTeamNotificationSetting = {
  id: string;
  workspaceId: string;
  userId: string;
  teamId: string;
  issueAdded: boolean;
  issueDone: boolean;
  updatedAt: string;
};

export const NOTIFICATION_TYPES = [
  "issue_assigned",
  "issue_mentioned",
  "issue_comment",
  "issue_comment_reply",
  "issue_status",
  "issue_priority_urgent",
  "team_issue_added",
  "team_issue_done",
  "project_update",
  "initiative_update",
  "reminder",
  "document_comment",
  "document_comment_reply",
  "document_mentioned",
  "document_shared",
  "document_changed",
  "issue_sla_high_risk",
  "issue_sla_breached",
] as const;
export type NotificationType = (typeof NOTIFICATION_TYPES)[number];

/** Settings group notification types; each can be turned off for the inbox and for email. */
export const NOTIFICATION_CATEGORIES = [
  "assignments",
  "mentions",
  "comments",
  "changes",
  "updates",
  "reminders",
] as const;
export type NotificationCategory = (typeof NOTIFICATION_CATEGORIES)[number];

/** Null: always delivered (the team bell options are their own opt-in). */
export const NOTIFICATION_CATEGORY: Record<NotificationType, NotificationCategory | null> = {
  issue_assigned: "assignments",
  issue_mentioned: "mentions",
  issue_comment: "comments",
  issue_comment_reply: "comments",
  issue_status: "changes",
  issue_priority_urgent: "changes",
  team_issue_added: null,
  team_issue_done: null,
  project_update: "updates",
  initiative_update: "updates",
  reminder: "reminders",
  // Documents reuse the existing categories, so settings keep one toggle per kind of news.
  document_comment: "comments",
  document_comment_reply: "comments",
  document_mentioned: "mentions",
  document_shared: "assignments",
  document_changed: "changes",
  // SLA warnings go to whoever owns the issue, like an assignment.
  issue_sla_high_risk: "assignments",
  issue_sla_breached: "assignments",
};

/**
 * When one event gives a person several reasons to hear about it, only the first of these is
 * kept (an assignment that also changes the status is "assigned to you", once).
 */
export const NOTIFICATION_PRECEDENCE: readonly NotificationType[] = [
  "reminder",
  "issue_sla_breached",
  "issue_sla_high_risk",
  "issue_mentioned",
  "document_mentioned",
  "issue_assigned",
  "document_shared",
  "issue_comment_reply",
  "issue_comment",
  "issue_status",
  "team_issue_done",
  "issue_priority_urgent",
  "team_issue_added",
  "project_update",
  "initiative_update",
  "document_comment_reply",
  "document_comment",
  "document_changed",
];

export type SyncedNotification = {
  id: string;
  workspaceId: string;
  userId: string;
  actorId: string | null;
  type: NotificationType;
  issueId: string | null;
  commentId: string | null;
  projectId: string | null;
  initiativeId: string | null;
  projectUpdateId: string | null;
  initiativeUpdateId: string | null;
  documentId: string | null;
  data: Record<string, unknown>;
  readAt: string | null;
  snoozedUntil: string | null;
  createdAt: string;
};

/** Read or unread, snooze or wake: what a person changes on their own notification. */
export const updateNotificationSchema = z
  .object({
    readAt: z.iso.datetime({ offset: true }).nullable().optional(),
    snoozedUntil: z.iso.datetime({ offset: true }).nullable().optional(),
  })
  .refine((v) => v.readAt !== undefined || v.snoozedUntil !== undefined, "Nothing to change");
export type UpdateNotificationInput = z.input<typeof updateNotificationSchema>;

/**
 * Whole-inbox actions: Alt+U marks everything read, Shift+Backspace deletes what's read, and
 * "Delete all" (inbox menu) empties the inbox, snoozed ones included.
 */
export const bulkNotificationSchema = z.object({
  action: z.enum(["readAll", "deleteRead", "deleteAll"]),
});
export type BulkNotificationInput = z.input<typeof bulkNotificationSchema>;

/** Showing now: not snoozed, or the snooze ran out. */
export function isNotificationVisible(n: SyncedNotification, now = Date.now()): boolean {
  return !n.snoozedUntil || Date.parse(n.snoozedUntil) <= now;
}

const categoryToggles = z.object(
  Object.fromEntries(NOTIFICATION_CATEGORIES.map((c) => [c, z.boolean()])) as Record<
    NotificationCategory,
    z.ZodBoolean
  >,
);

export const EMAIL_MODES = ["digest", "immediate", "off"] as const;

export const notificationPreferencesSchema = z.object({
  inbox: categoryToggles,
  email: categoryToggles,
  emailMode: z.enum(EMAIL_MODES),
});
export type NotificationPreferences = z.infer<typeof notificationPreferencesSchema>;

export const DEFAULT_NOTIFICATION_PREFERENCES: NotificationPreferences = {
  inbox: {
    assignments: true,
    mentions: true,
    comments: true,
    changes: true,
    updates: true,
    reminders: true,
  },
  email: {
    assignments: true,
    mentions: true,
    comments: false,
    changes: false,
    updates: false,
    reminders: true,
  },
  emailMode: "digest",
};

export const notificationPreferencesPatchSchema = z.object({
  inbox: categoryToggles.partial().optional(),
  email: categoryToggles.partial().optional(),
  emailMode: z.enum(EMAIL_MODES).optional(),
});
export type NotificationPreferencesPatch = z.input<typeof notificationPreferencesPatchSchema>;

/** Stored JSON may predate a category: each missing or invalid value takes its default. */
export function readNotificationPreferences(raw: unknown): NotificationPreferences {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const toggles = (key: "inbox" | "email") => {
    const stored = (r[key] && typeof r[key] === "object" ? r[key] : {}) as Record<string, unknown>;
    const out = { ...DEFAULT_NOTIFICATION_PREFERENCES[key] };
    for (const c of NOTIFICATION_CATEGORIES)
      if (typeof stored[c] === "boolean") out[c] = stored[c] as boolean;
    return out;
  };
  const mode = z.enum(EMAIL_MODES).safeParse(r.emailMode);
  return {
    inbox: toggles("inbox"),
    email: toggles("email"),
    emailMode: mode.success ? mode.data : DEFAULT_NOTIFICATION_PREFERENCES.emailMode,
  };
}

export function mergeNotificationPreferences(
  prev: NotificationPreferences,
  patch: NotificationPreferencesPatch,
): NotificationPreferences {
  return {
    inbox: { ...prev.inbox, ...patch.inbox },
    email: { ...prev.email, ...patch.email },
    emailMode: patch.emailMode ?? prev.emailMode,
  };
}
