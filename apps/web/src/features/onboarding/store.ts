import { Store, useSelector } from "@tanstack/react-store";
import type { StepId } from "./steps.ts";

/** What the user has typed so far. Drives the live app preview; the server is the source of truth. */
export type Draft = {
  step: StepId;
  firstName: string;
  lastName: string;
  image: string | null;
  email: string;
  workspaceName: string;
  logoUrl: string | null;
  urlKey: string;
  teamName: string;
  teamKey: string;
  invites: string[];
};

export const draftStore = new Store<Draft>({
  step: "profile",
  firstName: "",
  lastName: "",
  image: null,
  email: "",
  workspaceName: "",
  logoUrl: null,
  urlKey: "",
  teamName: "",
  teamKey: "",
  invites: [],
});

export function setDraft(patch: Partial<Draft>) {
  draftStore.setState((d) => ({ ...d, ...patch }));
}

export function useDraft<T>(select: (d: Draft) => T): T {
  return useSelector(draftStore, select);
}
