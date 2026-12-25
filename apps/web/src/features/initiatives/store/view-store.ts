/**
 * The initiatives list's view preferences per workspace: grouping, ordering, visible properties
 * and filters. Local UI state, kept in localStorage so a reload keeps the view. Stored values are
 * read back through Zod; anything that doesn't parse falls back to the defaults.
 */
import { Store, useSelector } from "@tanstack/react-store";
import { z } from "zod";
import { EMPTY_FILTER, type FilterGroup, filterGroupSchema } from "../model/filters.ts";
import {
  DEFAULT_PROPERTIES,
  DISPLAY_PROPERTIES,
  type DisplayProperty,
  GROUPINGS,
  type Grouping,
  ORDERINGS,
  type Ordering,
} from "../model/view-config.ts";

export type InitiativesView = {
  grouping: Grouping;
  ordering: Ordering;
  properties: DisplayProperty[];
  filter: FilterGroup;
};

export const DEFAULT_VIEW: InitiativesView = {
  grouping: "none",
  ordering: "manual",
  properties: DEFAULT_PROPERTIES,
  filter: EMPTY_FILTER,
};

const ids = <T extends readonly { id: string }[]>(xs: T) =>
  xs.map((x) => x.id) as [T[number]["id"], ...T[number]["id"][]];

const viewSchema = z.object({
  grouping: z.enum(ids(GROUPINGS)).catch(DEFAULT_VIEW.grouping),
  ordering: z.enum(ids(ORDERINGS)).catch(DEFAULT_VIEW.ordering),
  properties: z.array(z.enum(ids(DISPLAY_PROPERTIES))).catch(DEFAULT_VIEW.properties),
  filter: filterGroupSchema.catch(EMPTY_FILTER),
});

/** A saved view's display options (V6) with its filter, through the same schema as storage. */
export function initiativesViewFrom(display: unknown, filter: FilterGroup): InitiativesView {
  const d = display && typeof display === "object" ? display : {};
  const parsed = viewSchema.safeParse({ ...d, filter });
  return parsed.success ? parsed.data : { ...DEFAULT_VIEW, filter };
}

const storageKey = (workspaceId: string) => `clyra:initiatives-view:${workspaceId}`;

function readStored(workspaceId: string): InitiativesView {
  if (typeof localStorage === "undefined") return DEFAULT_VIEW;
  try {
    const raw = localStorage.getItem(storageKey(workspaceId));
    if (!raw) return DEFAULT_VIEW;
    const parsed = viewSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : DEFAULT_VIEW;
  } catch {
    return DEFAULT_VIEW;
  }
}

function writeStored(workspaceId: string, view: InitiativesView) {
  try {
    localStorage.setItem(storageKey(workspaceId), JSON.stringify(view));
  } catch {
    // Storage full or blocked (private mode): the view still works for this session.
  }
}

const views = new Store<Record<string, InitiativesView>>({});

// What storage held, read once per workspace: selectors must return the same object each time.
const stored = new Map<string, InitiativesView>();
function storedView(workspaceId: string): InitiativesView {
  let view = stored.get(workspaceId);
  if (!view) {
    view = readStored(workspaceId);
    stored.set(workspaceId, view);
  }
  return view;
}

function current(workspaceId: string): InitiativesView {
  return views.state[workspaceId] ?? storedView(workspaceId);
}

export function useInitiativesView(workspaceId: string): InitiativesView {
  return useSelector(views, (s) => s[workspaceId] ?? storedView(workspaceId));
}

export function setInitiativesView(workspaceId: string, patch: Partial<InitiativesView>) {
  const next = { ...current(workspaceId), ...patch };
  views.setState((s) => ({ ...s, [workspaceId]: next }));
  writeStored(workspaceId, next);
}

export function updateFilter(workspaceId: string, change: (f: FilterGroup) => FilterGroup) {
  setInitiativesView(workspaceId, { filter: change(current(workspaceId).filter) });
}

export function clearFilter(workspaceId: string) {
  setInitiativesView(workspaceId, { filter: EMPTY_FILTER });
}

export function toggleProperty(workspaceId: string, property: DisplayProperty) {
  const { properties } = current(workspaceId);
  setInitiativesView(workspaceId, {
    properties: properties.includes(property)
      ? properties.filter((p) => p !== property)
      : // Keep the display menu's order, whatever order they were switched on in.
        DISPLAY_PROPERTIES.map((p) => p.id).filter((p) => p === property || properties.includes(p)),
  });
}
