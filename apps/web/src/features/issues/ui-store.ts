/** View preferences and dialog state for the issue screens (local UI state, not synced). */
import type { CreateIssueInput } from "@clyra/domain";
import { Store, useSelector } from "@tanstack/react-store";
import { EMPTY_FILTERS, type IssueFilters, type Ordering } from "./lib/view.ts";

export type DisplayProperty = "labels" | "dueDate" | "estimate" | "assignee" | "created";

export const DISPLAY_PROPERTIES: { value: DisplayProperty; label: string }[] = [
  { value: "labels", label: "Labels" },
  { value: "dueDate", label: "Due date" },
  { value: "estimate", label: "Estimate" },
  { value: "assignee", label: "Assignee" },
  { value: "created", label: "Created" },
];

/** What the create dialog opens with: issue fields, plus issues to link as related. */
export type CreateIssueDefaults = Partial<CreateIssueInput> & { relatedIssueIds?: string[] };

type IssuesUi = {
  filters: IssueFilters;
  ordering: Ordering;
  properties: DisplayProperty[];
  showEmptyGroups: boolean;
  /** Parent team views include their sub-teams' issues (T22). */
  showSubTeamIssues: boolean;
  create: {
    open: boolean;
    defaults: CreateIssueDefaults;
    /** Bumped on every open so the form remounts with fresh defaults. */
    session: number;
  };
};

export const issuesUi = new Store<IssuesUi>({
  filters: EMPTY_FILTERS,
  ordering: "priority",
  properties: ["labels", "dueDate", "estimate", "assignee", "created"],
  showEmptyGroups: true,
  showSubTeamIssues: true,
  create: { open: false, defaults: {}, session: 0 },
});

export function useIssuesUi<T>(select: (s: IssuesUi) => T): T {
  return useSelector(issuesUi, select);
}

export function setIssuesUi(patch: Partial<IssuesUi>) {
  issuesUi.setState((s) => ({ ...s, ...patch }));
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
