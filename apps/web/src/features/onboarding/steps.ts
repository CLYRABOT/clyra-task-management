import { redirect } from "@tanstack/react-router";
import { type Me, stepPath } from "#/shared/lib/queries.ts";

export const STEPS = ["profile", "workspace", "team", "invite"] as const;
export type StepId = (typeof STEPS)[number];

export const stepNumber = (id: StepId) => STEPS.indexOf(id) + 1;

/**
 * Steps that create records (workspace, team) can't be revisited, or a second record would
 * be created. Profile can always be edited; invite opens once a team exists.
 */
export function guardStep(me: Me, id: StepId): void {
  const current = me.onboarding.step;
  const allowed =
    id === "invite"
      ? current === "done"
      : current !== "done" && (id === "profile" || id === current);
  if (!allowed) throw redirect({ href: stepPath(me) });
}
