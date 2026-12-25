/** View preferences and dialog state for the issue screens (local UI state, not synced). */
import type { CreateIssueInput } from "@clyra/domain";
import { Store, useSelector } from "@tanstack/react-store";
import { createContext, useContext } from "react";
import { type IssueDisplay, parseDisplay } from "./lib/display.ts";
import { EMPTY_FILTERS, type IssueFilters } from "./lib/view.ts";

export type { DisplayProperty } from "./lib/display.ts";

/** The side panel next to a list or board: Insights (a chart) or Details (counts by property). */
export type IssuesPanel = "none" | "insights" | "details";

/** What the create dialog opens with: issue fields, plus issues to link as related. */
export type CreateIssueDefaults = Partial<CreateIssueInput> & { relatedIssueIds?: string[] };

const DISPLAY_KEY = "clyra.issues.display.v1";

function loadDisplay(): IssueDisplay {
  try {
    if (typeof localStorage === "undefined") return parseDisplay(null);
    return parseDisplay(JSON.parse(localStorage.getItem(DISPLAY_KEY) ?? "null"));
  } catch {
    return parseDisplay(null);
  }
}

type IssuesUi = {
  filters: IssueFilters;
  /** Kept in localStorage, so a reload keeps how the lists look. */
  display: IssueDisplay;
  panel: IssuesPanel;
  create: {
    open: boolean;
    defaults: CreateIssueDefaults;
    /** Bumped on every open so the form remounts with fresh defaults. */
    session: number;
  };
};

export const issuesUi = new Store<IssuesUi>({
  filters: EMPTY_FILTERS,
  display: loadDisplay(),
  panel: "none",
  create: { open: false, defaults: {}, session: 0 },
});

export function useIssuesUi<T>(select: (s: IssuesUi) => T): T {
  return useSelector(issuesUi, select);
}

export function setIssuesUi(patch: Partial<IssuesUi>) {
  issuesUi.setState((s) => ({ ...s, ...patch }));
}

/**
 * A saved view (V6) shows its own display options instead of the shared ones: lists and the
 * display menu inside this provider read and write the view's copy.
 */
const DisplayOverride = createContext<{
  display: IssueDisplay;
  set: (patch: Partial<IssueDisplay>) => void;
} | null>(null);
export const IssueDisplayProvider = DisplayOverride.Provider;

export function useDisplay(): IssueDisplay {
  const override = useContext(DisplayOverride);
  const shared = useSelector(issuesUi, (s) => s.display);
  return override?.display ?? shared;
}

/** Where display changes go: the view's copy inside an `IssueDisplayProvider`, else everyone's. */
export function useSetDisplay(): (patch: Partial<IssueDisplay>) => void {
  return useContext(DisplayOverride)?.set ?? setDisplay;
}

export function setDisplay(patch: Partial<IssueDisplay>) {
  issuesUi.setState((s) => ({ ...s, display: { ...s.display, ...patch } }));
  try {
    localStorage.setItem(DISPLAY_KEY, JSON.stringify(issuesUi.state.display));
  } catch {
    // Private mode or a full quota: the choice still holds until reload.
  }
}

/** Opens a side panel, or closes it when it's the one already open. */
export function togglePanel(panel: Exclude<IssuesPanel, "none">) {
  issuesUi.setState((s) => ({ ...s, panel: s.panel === panel ? "none" : panel }));
}

export function toggleFilter<K extends keyof IssueFilters>(key: K, value: IssueFilters[K][number]) {
  issuesUi.setState((s) => {
    const current = s.filters[key] as IssueFilters[K][number][];
    const next = current.includes(value) ? current.filter((v) => v !== value) : [...current, value];
    return { ...s, filters: { ...s.filters, [key]: next } };
  });
}

export function clearFilters() {
  setIssuesUi({ filters: EMPTY_FILTERS });
}

/** Opens the create-issue dialog, prefilled (e.g. a column's state or a parent issue). */
export function openCreateIssue(defaults: CreateIssueDefaults = {}) {
  issuesUi.setState((s) => ({
    ...s,
    create: { open: true, defaults, session: s.create.session + 1 },
  }));
}

/** "Create more": a fresh form with the same defaults, dialog stays open. */
export function restartCreateIssue() {
  issuesUi.setState((s) => ({ ...s, create: { ...s.create, session: s.create.session + 1 } }));
}

export function closeCreateIssue() {
  issuesUi.setState((s) => ({ ...s, create: { ...s.create, open: false } }));
}
