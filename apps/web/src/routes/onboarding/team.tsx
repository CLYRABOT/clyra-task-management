import { createFileRoute } from "@tanstack/react-router";
import { guardStep, TeamStep } from "#/features/onboarding/index.ts";

export const Route = createFileRoute("/onboarding/team")({
  beforeLoad: ({ context }) => guardStep(context.me, "team"),
  component: TeamStep,
});
