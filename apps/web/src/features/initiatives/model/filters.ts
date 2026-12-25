/**
 * Initiative filters: the shared view-filter tree from `@clyra/domain` (V1), with initiative
 * fields. The filter bar shows a top-level AND of plain conditions as chips; the advanced builder
 * edits any tree of AND/OR groups. `"me"` stands for whoever is looking, so a saved view works for
 * everyone; `"none"` matches an unset field.
 */
import {
  FILTER_ME,
  FILTER_NONE,
  INITIATIVE_DATE_FIELDS,
  INITIATIVE_SET_FIELDS,
  matchesViewFilter,
  pruneViewFilter,
  replaceCondition as replaceViewCondition,
  type ViewCondition,
  type ViewDateCondition,
  type ViewFilterContext,
  type ViewFilterGroup,
  type ViewFilterNode,
  type ViewSetCondition,
  type ViewTextCondition,
  addCondition as viewAddCondition,
  barConditions as viewBarConditions,
  conditionCount as viewConditionCount,
  viewFilterSchema,
  selectedValues as viewSelectedValues,
  toggleSetValue as viewToggleSetValue,
} from "@clyra/domain";
import type { InitiativeFacts } from "./facts.ts";

export const SET_FIELDS = INITIATIVE_SET_FIELDS;
export type SetField = (typeof SET_FIELDS)[number];

export const DATE_FIELDS = INITIATIVE_DATE_FIELDS;
export type DateField = (typeof DATE_FIELDS)[number];

export const ME = FILTER_ME;
export const NONE = FILTER_NONE;

export type SetCondition = ViewSetCondition<SetField>;
export type DateCondition = ViewDateCondition<DateField>;
export type TextCondition = ViewTextCondition;
export type Condition = ViewCondition<SetField, DateField>;
export type FilterGroup = ViewFilterGroup<SetField, DateField>;
export type FilterNode = ViewFilterNode<SetField, DateField>;

export const EMPTY_FILTER: FilterGroup = { kind: "group", combinator: "and", children: [] };

/** The persisted shape (localStorage), checked on the way back in. */
export const filterGroupSchema = viewFilterSchema("initiative");

/* ---- matching ---- */

export type MatchContext = ViewFilterContext;

function setValues(f: InitiativeFacts, field: SetField): string[] {
  const i = f.initiative;
  switch (field) {
    case "status":
      return [i.status];
    case "priority":
      return [String(i.priority)];
    case "owner":
      return i.ownerId ? [i.ownerId] : [];
    case "creator":
      return i.creatorId ? [i.creatorId] : [];
    case "team":
      return f.teamIds;
    case "label":
      return i.labelIds;
    case "health":
      return f.health ? [f.health] : [];
  }
}

export function matchesFilter(node: FilterNode, f: InitiativeFacts, ctx: MatchContext): boolean {
  return matchesViewFilter(
    node,
    {
      set: (field) => setValues(f, field),
      date: (field) => f.initiative[field] ?? null,
      text: () => `${f.initiative.name}\n${f.initiative.summary ?? ""}`,
    },
    ctx,
  );
}

/* ---- editing helpers for the filter bar ---- */

export const conditionCount = (node: FilterNode) => viewConditionCount(node);
export const isEmptyFilter = (root: FilterGroup) => conditionCount(root) === 0;
export const barConditions = (root: FilterGroup) => viewBarConditions(root);
export const toggleSetValue = (root: FilterGroup, field: SetField, value: string) =>
  viewToggleSetValue(root, field, value);
export const addCondition = (root: FilterGroup, condition: Condition) =>
  viewAddCondition(root, condition);
export const replaceCondition = (root: FilterGroup, index: number, next: FilterNode | null) =>
  replaceViewCondition(root, index, next);
export const selectedValues = (root: FilterGroup, field: SetField) =>
  viewSelectedValues(root, field);
export const pruneFilter = (root: FilterGroup) => pruneViewFilter(root);
