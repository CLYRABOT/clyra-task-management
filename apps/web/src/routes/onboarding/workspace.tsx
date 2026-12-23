import { createFileRoute } from "@tanstack/react-router";
import { guardStep, WorkspaceStep } from "#/features/onboarding/index.ts";

export const Route = createFileRoute("/onboarding/workspace")({
  beforeLoad: ({ context }) => guardStep(context.me, "workspace"),
  component: WorkspaceStep,
});
