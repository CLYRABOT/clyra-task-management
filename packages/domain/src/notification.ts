import { z } from "zod";

/**
 * Subscriptions and notification settings (ADR-0011). Subscribing is personal: only the
 * subscriber's client receives the row.
 */

export const subscriptionTargetSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("issue"), issueId: z.uuid() }),
  z.object({ kind: z.literal("project"), projectId: z.uuid() }),
  z.object({ kind: z.literal("initiative"), initiativeId: z.uuid() }),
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
