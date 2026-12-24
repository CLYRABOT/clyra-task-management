import { createFileRoute } from "@tanstack/react-router";
import { guardStep, WorkspaceStep } from "#/features/onboarding/index.ts";

export const Route = createFileRoute("/onboarding/workspace")({
  // ?another=1: someone who already has a workspace creates or joins one more.
  validateSearch: (s: Record<string, unknown>): { another?: boolean } =>
    s.another === true || s.another === 1 || s.another === "1" ? { another: true } : {},
  beforeLoad: ({ context, search }) => {
    if (search.another && context.me.onboarding.step === "done") return;
    guardStep(context.me, "workspace");
  },
  component: WorkspaceStep,
});
