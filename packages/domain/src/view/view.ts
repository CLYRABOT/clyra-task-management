/**
 * Saved views (Batch 6, V2): a named filter over issues, projects or initiatives, with how the
 * list looks. A view is personal (its owner only), a team's (that team's members) or the
 * workspace's (every member but guests).
 */
import { z } from "zod";
import {
  VIEW_KINDS,
  type ViewFilterGroup,
  type ViewKind,
  viewFilterSchema,
} from "../view-filter/index.ts";

export const VIEW_SCOPES = ["personal", "team", "workspace"] as const;
export type ViewScope = (typeof VIEW_SCOPES)[number];

/** The stored display options stay small; their shape belongs to each list. */
export const MAX_VIEW_DISPLAY_BYTES = 8_000;

const name = z.string().trim().min(1, "Give the view a name").max(80, "At most 80 characters");
const description = z.string().trim().max(500, "At most 500 characters").nullable();
const icon = z.string().trim().min(1).max(32).nullable();
const color = z
  .string()
  .regex(/^#[0-9a-fA-F]{6}$/, "Pick a colour")
  .nullable();
const display = z
  .record(z.string(), z.unknown())
  .refine(
    (d) => JSON.stringify(d).length <= MAX_VIEW_DISPLAY_BYTES,
    "Display options are too large",
  );
const placement = z.object({ scope: z.enum(VIEW_SCOPES), teamId: z.uuid().nullable().optional() });

/** A team view names its team; the other scopes must not. */
function checkPlacement(v: { scope?: ViewScope; teamId?: string | null }, ctx: z.RefinementCtx) {
  if (v.scope === undefined) return;
  if (v.scope === "team" && !v.teamId)
    ctx.addIssue({ code: "custom", message: "Pick a team", path: ["teamId"] });
  if (v.scope !== "team" && v.teamId)
    ctx.addIssue({ code: "custom", message: "Only team views have a team", path: ["teamId"] });
}

/** The filter must use the fields of the view's kind. */
function checkFilter(kind: ViewKind, filter: unknown, ctx: z.RefinementCtx) {
  const parsed = viewFilterSchema(kind).safeParse(filter);
  if (!parsed.success)
    ctx.addIssue({
      code: "custom",
      message: parsed.error.issues[0]?.message ?? "Invalid filter",
      path: ["filter"],
    });
}

const filterShape = z.record(z.string(), z.unknown());

/** The name and description a view form edits (the web save and new-view dialogs). */
export const viewDetailsSchema = z.object({
  name,
  description: z.string().trim().max(500, "At most 500 characters"),
});

export const createViewSchema = z
  .object({
    id: z.uuid(),
    kind: z.enum(VIEW_KINDS),
    name,
    description: description.optional(),
    icon: icon.optional(),
    color: color.optional(),
    filter: filterShape,
    display: display.optional(),
    /** Show it as a tab on the team's issues page instead of in the Views lists (V7). */
    contextual: z.boolean().optional(),
  })
  .extend(placement.shape)
  .superRefine((v, ctx) => {
    checkPlacement(v, ctx);
    if (v.contextual && v.scope !== "team")
      ctx.addIssue({
        code: "custom",
        message: "Only team views can be team tabs",
        path: ["contextual"],
      });
    checkFilter(v.kind, v.filter, ctx);
  });
export type CreateViewInput = z.input<typeof createViewSchema>;

/** Edits; the filter is checked against the view's kind by the command, which knows it. */
export const updateViewSchema = z
  .object({
    name: name.optional(),
    description: description.optional(),
    icon: icon.optional(),
    color: color.optional(),
    filter: filterShape.optional(),
    display: display.optional(),
    sortOrder: z.number().finite().optional(),
  })
  .refine((v) => Object.keys(v).length > 0, "Nothing to change");
export type UpdateViewInput = z.input<typeof updateViewSchema>;

export const moveViewSchema = placement.superRefine(checkPlacement);
export type MoveViewInput = z.input<typeof moveViewSchema>;

export const setViewOwnerSchema = z.object({ ownerId: z.uuid() });

export const duplicateViewSchema = z
  .object({ id: z.uuid(), name: name.optional() })
  .extend({
    scope: z.enum(VIEW_SCOPES).default("personal"),
    teamId: z.uuid().nullable().optional(),
  })
  .superRefine(checkPlacement);
export type DuplicateViewInput = z.input<typeof duplicateViewSchema>;

/** Subscribe to an issue view: added, completed or canceled, or both (V8). */
export const viewSubscriptionSchema = z
  .object({ onAdded: z.boolean(), onDone: z.boolean() })
  .refine((v) => v.onAdded || v.onDone, "Pick at least one");
export type ViewSubscriptionInput = z.input<typeof viewSubscriptionSchema>;

/** Checks a filter against a kind, as a command does on update. */
export function parseViewFilter(kind: ViewKind, filter: unknown): ViewFilterGroup {
  return viewFilterSchema(kind).parse(filter) as ViewFilterGroup;
}

export type SyncedView = {
  id: string;
  workspaceId: string;
  kind: ViewKind;
  scope: ViewScope;
  teamId: string | null;
  ownerId: string | null;
  creatorId: string | null;
  name: string;
  description: string | null;
  icon: string | null;
  color: string | null;
  filter: ViewFilterGroup;
  display: Record<string, unknown>;
  sortOrder: number;
  contextual: boolean;
  deletedAt: string | null;
  createdAt: string;
  updatedAt: string;
};

export type SyncedViewSubscription = {
  id: string;
  workspaceId: string;
  viewId: string;
  userId: string;
  onAdded: boolean;
  onDone: boolean;
  createdAt: string;
};
