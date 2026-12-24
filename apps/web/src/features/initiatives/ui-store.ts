/** The create-initiative dialog's state (local UI, not synced). */
import { Store, useSelector } from "@tanstack/react-store";

type InitiativesUi = {
  create: {
    open: boolean;
    /** Created as a sub-initiative of these (opened from an initiative page). */
    parentIds: string[];
    /** Bumped on every open so the form remounts fresh. */
    session: number;
  };
};

const initiativesUi = new Store<InitiativesUi>({
  create: { open: false, parentIds: [], session: 0 },
});

export function useInitiativesUi<T>(select: (s: InitiativesUi) => T): T {
  return useSelector(initiativesUi, select);
}

export function openCreateInitiative(parentIds: string[] = []) {
  initiativesUi.setState((s) => ({
    create: { open: true, parentIds, session: s.create.session + 1 },
  }));
}

export function closeCreateInitiative() {
  initiativesUi.setState((s) => ({ create: { ...s.create, open: false } }));
}
