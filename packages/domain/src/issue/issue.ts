/**
 * Issues, labels and relations: the shapes the sync engine ships to clients and the
 * validation the create-issue form and the issue commands share.
 */
import { z } from "zod";
import { docBodySchema } from "../shared/doc.ts";

/** Linear's scale: 0 none, 1 urgent, 2 high, 3 medium, 4 low. Sorting "by priority" puts 0 last. */
export const PRIORITIES = [
  { value: 0, label: "No priority" },
  { value: 1, label: "Urgent" },
  { value: 2, label: "High" },
  { value: 3, label: "Medium" },
  { value: 4, label: "Low" },
] as const;
export const prioritySchema = z.number().int().min(0).max(4);
export type Priority = 0 | 1 | 2 | 3 | 4;

export const WORKFLOW_STATE_TYPES = [
  "triage",
  "backlog",
  "unstarted",
  "started",
  "completed",
  "canceled",
] as const;
export type WorkflowStateType = (typeof WORKFLOW_STATE_TYPES)[number];

/** Fibonacci-ish points, like Linear's default estimate scale. */
export const ESTIMATES = [0, 1, 2, 3, 5, 8, 13] as const;
export const estimateSchema = z
  .number()
  .int()
  .refine((n) => (ESTIMATES as readonly number[]).includes(n), "Pick a value from the scale");

export const RELATION_TYPES = ["blocks", "related", "duplicate"] as const;
export type RelationType = (typeof RELATION_TYPES)[number];

const isoDate = z.iso.date("Use YYYY-MM-DD");

export const issueTitleSchema = z
  .string()
  .trim()
  .min(1, "Give the issue a title")
  .max(255, "Keep the title under 255 characters");
export const issueDescriptionSchema = z.string().max(100_000, "Description is too long");

export const createIssueSchema = z.object({
  /** Client-generated UUIDv7 so the issue can be shown optimistically before the server answers. */
  id: z.uuid(),
  teamId: z.uuid(),
  title: issueTitleSchema,
  description: issueDescriptionSchema.nullable(),
  /** Omitted: the team's default state (first backlog/unstarted state). */
  stateId: z.uuid().nullable(),
  assigneeId: z.uuid().nullable(),
  priority: prioritySchema,
  estimate: estimateSchema.nullable(),
  labelIds: z.array(z.uuid()).max(20),
  parentId: z.uuid().nullable(),
  dueDate: isoDate.nullable(),
  /** The project must include the issue's team; a milestone must belong to the project. */
  projectId: z.uuid().nullish(),
  milestoneId: z.uuid().nullish(),
  /** A cycle of the issue's team that hasn't completed. */
  cycleId: z.uuid().nullish(),
  /**
   * The description as a rich document (mentions, quotes…). When given it wins over `description`,
   * which the server derives from it, and it seeds the issue's collaborative document.
   */
  descriptionDoc: docBodySchema.nullish(),
});
export type CreateIssueInput = z.infer<typeof createIssueSchema>;

/** Most sub-issues one duplicate copies along. */
export const MAX_DUPLICATED_SUB_ISSUES = 50;

/**
 * Copy an issue (and optionally its sub-issues). Ids come from the client so the copies can show
 * before the server answers; `subIssues` pairs each copy's id with the sub-issue it copies.
 */
export const duplicateIssueSchema = z.object({
  id: z.uuid(),
  sourceId: z.uuid(),
  subIssues: z.array(z.object({ id: z.uuid(), sourceId: z.uuid() })).max(MAX_DUPLICATED_SUB_ISSUES),
});
export type DuplicateIssueInput = z.infer<typeof duplicateIssueSchema>;

/** Field-level patch: only the fields present change (last writer wins per field). */
export const updateIssueSchema = z
  .object({
    title: issueTitleSchema,
    description: issueDescriptionSchema.nullable(),
    stateId: z.uuid(),
    assigneeId: z.uuid().nullable(),
    priority: prioritySchema,
    estimate: estimateSchema.nullable(),
    parentId: z.uuid().nullable(),
    dueDate: isoDate.nullable(),
    teamId: z.uuid(),
    projectId: z.uuid().nullable(),
    milestoneId: z.uuid().nullable(),
    cycleId: z.uuid().nullable(),
    /** Manual order inside a column/list (fractional index as a float). */
    sortOrder: z.number().finite(),
    /** An SLA set by hand: when it breaches (it starts now), or null to remove it. */
    slaBreachesAt: z.iso.datetime({ offset: true }).nullable(),
  })
  .partial()
  .refine((p) => Object.keys(p).length > 0, "Nothing to update");
export type UpdateIssueInput = z.infer<typeof updateIssueSchema>;

export const labelSchema = z.object({
  id: z.uuid(),
  /** Null: a workspace label, available to every team. */
  teamId: z.uuid().nullable(),
  name: z.string().trim().min(1, "Required").max(48, "At most 48 characters"),
  color: z.string().regex(/^#[0-9a-f]{6}$/i, "Use a hex color like #4f46e5"),
  description: z.string().trim().max(255, "At most 255 characters").nullable().optional(),
  /** The label group this label belongs to. */
  parentId: z.uuid().nullable().optional(),
  /** A group: holds labels, isn't applied to issues itself. */
  isGroup: z.boolean().optional(),
});
export type LabelInput = z.input<typeof labelSchema>;

export const labelPatchSchema = z
  .object({
    name: labelSchema.shape.name,
    color: labelSchema.shape.color,
    description: labelSchema.shape.description,
    parentId: labelSchema.shape.parentId,
  })
  .partial();
export type LabelPatch = z.input<typeof labelPatchSchema>;

export const labelArchiveSchema = z.object({ archived: z.boolean() });
export type LabelArchiveInput = z.input<typeof labelArchiveSchema>;

/** Merge `sourceIds` into the target label: their issues get the target, then they're deleted. */
export const labelMergeSchema = z.object({
  sourceIds: z.array(z.uuid()).min(1, "Pick labels to merge").max(100),
});
export type LabelMergeInput = z.input<typeof labelMergeSchema>;

type GroupedLabel = { id: string; name: string; parentId: string | null; isGroup: boolean };

/**
 * Why a set of labels can't go on one issue, or null: a group itself is never applied, and an issue
 * takes at most one label from each group.
 */
export function labelSetProblem(labels: GroupedLabel[], all: GroupedLabel[]): string | null {
  const group = labels.find((l) => l.isGroup);
  if (group) return `"${group.name}" is a label group; pick one of its labels`;
  const seen = new Map<string, string>();
  for (const l of labels) {
    if (!l.parentId) continue;
    const other = seen.get(l.parentId);
    if (other) {
      const name = all.find((g) => g.id === l.parentId)?.name ?? "this group";
      return `Only one label from "${name}" can be applied (${other}, ${l.name})`;
    }
    seen.set(l.parentId, l.name);
  }
  return null;
}

export const issueRelationSchema = z.object({
  id: z.uuid(),
  issueId: z.uuid(),
  relatedIssueId: z.uuid(),
  type: z.enum(RELATION_TYPES),
});
export type IssueRelationInput = z.infer<typeof issueRelationSchema>;

/* ---- Synced models: what clients hold in their local store (camelCase JSON, dates as ISO strings). ---- */

export type SyncedIssue = {
  id: string;
  workspaceId: string;
  teamId: string;
  /** Per-team sequence: ENG-123 → number 123. */
  number: number;
  title: string;
  description: string | null;
  stateId: string;
  assigneeId: string | null;
  creatorId: string | null;
  priority: Priority;
  estimate: number | null;
  parentId: string | null;
  dueDate: string | null;
  projectId: string | null;
  milestoneId: string | null;
  cycleId: string | null;
  sortOrder: number;
  startedAt: string | null;
  completedAt: string | null;
  canceledAt: string | null;
  /** When the SLA started and when it breaches; both null without one. */
  slaStartedAt: string | null;
  slaBreachesAt: string | null;
  createdAt: string;
  updatedAt: string;
};

export type SyncedTeam = {
  id: string;
  workspaceId: string;
  name: string;
  key: string;
  /** Keys from before a rename; ENG-12 still opens the issue after ENG became PLAT. */
  previousKeys: string[];
  description: string | null;
  icon: string | null;
  color: string | null;
  private: boolean;
  timeZone: string;
  cyclesEnabled: boolean;
  cycleDurationWeeks: number;
  cycleStartDay: number;
  cycleCooldownWeeks: number;
  cycleUpcomingCount: number;
  cycleAutoAddStarted: boolean;
  cycleAutoAddCompleted: boolean;
  cycleRemoveToBacklog: boolean;
  /** Parent team when this is a sub-team (T20). */
  parentId: string | null;
  subAccess: TeamSubAccess;
  inheritStates: boolean;
  inheritEstimates: boolean;
  autoCloseParent: boolean;
  autoCloseChildren: boolean;
  joinPolicy: TeamJoinPolicy;
  memberManage: TeamPermission;
  settingsManage: TeamPermission;
  /** Documents (DOC12): link sharing of the team's documents, and who may set it. */
  docLinkSharing: boolean;
  docLinkSharers: TeamPermission;
  /** Set while the team is retired (T11): read-only and hidden from pickers. */
  retiredAt: string | null;
  createdAt: string;
};

/** Administration → Teams (T6): every team of the workspace, private ones included, with counts. */
export type AdminTeamRow = SyncedTeam & {
  memberCount: number;
  issueCount: number;
  ownerIds: string[];
  /** Whether the viewing admin is on the team (else a private team isn't in their replica). */
  joined: boolean;
  /** Set on a deleted team, listed under Recently deleted until it's purged (T10). */
  deletedAt: string | null;
};

/** The team a key names: its current key, or one it had before a rename. */
export function teamForKey<T extends Pick<SyncedTeam, "key" | "previousKeys">>(
  teams: readonly T[],
  key: string,
): T | undefined {
  const k = key.toUpperCase();
  return teams.find((t) => t.key === k) ?? teams.find((t) => t.previousKeys.includes(k));
}

export const TEAM_JOIN_POLICIES = ["open", "invite"] as const;
/** Who sees a private sub-team besides its members (T21). */
export const TEAM_SUB_ACCESS = ["restricted", "private"] as const;
export type TeamSubAccess = (typeof TEAM_SUB_ACCESS)[number];
export type TeamJoinPolicy = (typeof TEAM_JOIN_POLICIES)[number];
/** Who, besides team owners and workspace admins, may do something in a team. */
export const TEAM_PERMISSIONS = ["owners", "members"] as const;
export type TeamPermission = (typeof TEAM_PERMISSIONS)[number];
export const TEAM_MEMBER_ROLES = ["owner", "member"] as const;
export type TeamMemberRole = (typeof TEAM_MEMBER_ROLES)[number];

export type SyncedWorkflowState = {
  id: string;
  workspaceId: string;
  teamId: string;
  name: string;
  type: WorkflowStateType;
  color: string;
  position: number;
};

export type SyncedLabel = {
  id: string;
  workspaceId: string;
  teamId: string | null;
  name: string;
  color: string;
  description: string | null;
  parentId: string | null;
  isGroup: boolean;
  /** Set when archived: kept on issues that have it, no longer offered for new ones. */
  archivedAt: string | null;
  createdAt: string;
};

/** An emoji reaction on an issue (one per person per emoji). */
export type SyncedIssueReaction = {
  id: string;
  workspaceId: string;
  issueId: string;
  userId: string;
  emoji: string;
  createdAt: string;
};

// Exactly one emoji, which may be several code points (skin tones, ZWJ sequences, flags,
// keycaps). A bare pictograph without its variation selector is accepted too.
export const emojiSchema = z
  .string()
  .min(1)
  .max(32)
  .refine((v) => /^(?:\p{RGI_Emoji}|\p{Extended_Pictographic}\uFE0F?)$/v.test(v), "Use an emoji");

export const reactionSchema = z.object({
  id: z.uuid(),
  issueId: z.uuid(),
  emoji: emojiSchema,
});
export type ReactionInput = z.infer<typeof reactionSchema>;

/** Join row: one per label on an issue. */
export type SyncedIssueLabel = {
  id: string;
  workspaceId: string;
  issueId: string;
  labelId: string;
};

export type SyncedIssueRelation = {
  id: string;
  workspaceId: string;
  issueId: string;
  relatedIssueId: string;
  type: RelationType;
};

/** A workspace member as clients see them (people pickers, avatars). */
export type SyncedUser = {
  id: string;
  workspaceId: string;
  name: string;
  displayName: string;
  image: string | null;
  role: "owner" | "admin" | "member" | "guest";
  /** IANA time zone, when known. */
  timeZone: string | null;
  /** Unique handle, shown instead of the name when a viewer prefers usernames. */
  username: string | null;
  /** Suspended members stay listed (history, old assignments) but can't be picked. */
  status: "active" | "suspended";
};

export type SyncedTeamMember = {
  id: string;
  workspaceId: string;
  teamId: string;
  principalId: string;
  role: TeamMemberRole;
};

/** ENG + 123 → "ENG-123". */
export function issueIdentifier(teamKey: string, number: number): string {
  return `${teamKey}-${number}`;
}

/** Midpoint ordering: place between two neighbours without renumbering others. */
export function sortOrderBetween(before: number | null, after: number | null): number {
  if (before === null && after === null) return 0;
  if (before === null) return (after as number) - 1;
  if (after === null) return before + 1;
  return (before + after) / 2;
}
