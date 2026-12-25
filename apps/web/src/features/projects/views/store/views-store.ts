/**
 * The projects page's saved views per workspace and which one is open. Local to this browser
 * (localStorage), read back through Zod; anything that doesn't parse falls back to the presets.
 * Shared views need a server table and come later (plan 06, step 8).
 */
import { newId } from "@clyra/domain";
import { Store, useSelector } from "@tanstack/react-store";
import { z } from "zod";
import {
  type GroupBy,
  LAYOUTS,
  type Layout,
  newView,
  normalizeColumns,
  PRESET_VIEWS,
  type ProjectsView,
  viewSchema,
} from "../model/views.ts";

type ViewsState = { views: ProjectsView[]; activeId: string };

const DEFAULT_STATE: ViewsState = { views: PRESET_VIEWS, activeId: "all" };

const stateSchema = z.object({
  views: z.array(viewSchema).min(1).catch(PRESET_VIEWS),
  activeId: z.string().catch("all"),
});

const storageKey = (workspaceId: string) => `clyra:project-views:${workspaceId}`;

function normalize(state: ViewsState): ViewsState {
  const views = state.views.map((v) => ({ ...v, columns: normalizeColumns(v.columns) }));
  const activeId = views.some((v) => v.id === state.activeId)
    ? state.activeId
    : (views[0]?.id ?? "all");
  return { views, activeId };
}

function readStored(workspaceId: string): ViewsState {
  if (typeof localStorage === "undefined") return normalize(DEFAULT_STATE);
  try {
    const raw = localStorage.getItem(storageKey(workspaceId));
    if (!raw) return normalize(DEFAULT_STATE);
    const parsed = stateSchema.safeParse(JSON.parse(raw));
    return normalize(parsed.success ? parsed.data : DEFAULT_STATE);
  } catch {
    return normalize(DEFAULT_STATE);
  }
}

function writeStored(workspaceId: string, state: ViewsState) {
  try {
    localStorage.setItem(storageKey(workspaceId), JSON.stringify(state));
  } catch {
    // Storage full or blocked (private mode): the views still work for this session.
  }
}

const store = new Store<Record<string, ViewsState>>({});

// What storage held, read once per workspace: selectors must return the same object each time.
const stored = new Map<string, ViewsState>();
function storedState(workspaceId: string): ViewsState {
  let state = stored.get(workspaceId);
  if (!state) {
    state = readStored(workspaceId);
    stored.set(workspaceId, state);
  }
  return state;
}

function current(workspaceId: string): ViewsState {
  return store.state[workspaceId] ?? storedState(workspaceId);
}

function commit(workspaceId: string, next: ViewsState) {
  store.setState((s) => ({ ...s, [workspaceId]: next }));
  writeStored(workspaceId, next);
}

export function useProjectViews(workspaceId: string): ViewsState {
  return useSelector(store, (s) => s[workspaceId] ?? storedState(workspaceId));
}

export function useActiveView(workspaceId: string): ProjectsView {
  const { views, activeId } = useProjectViews(workspaceId);
  return views.find((v) => v.id === activeId) ?? (views[0] as ProjectsView);
}

export function setActiveView(workspaceId: string, id: string) {
  const state = current(workspaceId);
  if (state.activeId !== id) commit(workspaceId, { ...state, activeId: id });
}

export function updateView(
  workspaceId: string,
  id: string,
  patch: Partial<ProjectsView> | ((v: ProjectsView) => Partial<ProjectsView>),
) {
  const state = current(workspaceId);
  commit(workspaceId, {
    ...state,
    views: state.views.map((v) =>
      v.id === id ? { ...v, ...(typeof patch === "function" ? patch(v) : patch) } : v,
    ),
  });
}

/** Adds a view after the open one and opens it. */
export function addView(workspaceId: string, layout: Layout, groupBy: GroupBy = "none") {
  const state = current(workspaceId);
  const base = LAYOUTS.find((l) => l.id === layout)?.label ?? "View";
  const taken = new Set(state.views.map((v) => v.name));
  let name = groupBy === "none" ? base : `By ${groupBy}`;
  for (let n = 2; taken.has(name); n++) name = `${base} ${n}`;
  const view = newView(newId(), name, layout, { groupBy });
  const at = state.views.findIndex((v) => v.id === state.activeId) + 1;
  const views = [...state.views.slice(0, at), view, ...state.views.slice(at)];
  commit(workspaceId, { views, activeId: view.id });
}

export function duplicateView(workspaceId: string, id: string) {
  const state = current(workspaceId);
  const src = state.views.find((v) => v.id === id);
  if (!src) return;
  const copy = { ...src, id: newId(), name: `${src.name} copy`.slice(0, 60) };
  const at = state.views.indexOf(src) + 1;
  const views = [...state.views.slice(0, at), copy, ...state.views.slice(at)];
  commit(workspaceId, { views, activeId: copy.id });
}

/** Removes a view; the last one stays. */
export function deleteView(workspaceId: string, id: string) {
  const state = current(workspaceId);
  if (state.views.length <= 1) return;
  const at = state.views.findIndex((v) => v.id === id);
  const views = state.views.filter((v) => v.id !== id);
  const activeId =
    state.activeId === id ? (views[Math.max(0, at - 1)]?.id ?? views[0]?.id ?? "") : state.activeId;
  commit(workspaceId, { views, activeId });
}
