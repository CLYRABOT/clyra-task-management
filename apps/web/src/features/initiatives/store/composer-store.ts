/**
 * The inline create composer (local UI, not synced). One draft at a time: the list shows it
 * when it has no parents, an initiative's sub-initiatives section when it's that parent's.
 */
import { Store, useSelector } from "@tanstack/react-store";

export type InitiativeDraft = {
  open: boolean;
  /** Created as a sub-initiative of these. Empty: a top-level initiative from the list. */
  parentIds: string[];
  /** Bumped on every start so the form remounts fresh. */
  session: number;
};

const draft = new Store<InitiativeDraft>({ open: false, parentIds: [], session: 0 });

export function useInitiativeDraft<T>(select: (s: InitiativeDraft) => T): T {
  return useSelector(draft, select);
}

/** Opens the composer, or restarts it with a blank form if it's already open. */
export function startInitiativeDraft(parentIds: string[] = []) {
  draft.setState((s) => ({ open: true, parentIds, session: s.session + 1 }));
}

export function closeInitiativeDraft() {
  draft.setState((s) => ({ ...s, open: false }));
}

/** Whether the open draft belongs where `parentId` (or the top-level list, when null) lives. */
export function draftIsFor(s: InitiativeDraft, parentId: string | null): boolean {
  if (!s.open) return false;
  return parentId === null ? s.parentIds.length === 0 : s.parentIds.includes(parentId);
}
