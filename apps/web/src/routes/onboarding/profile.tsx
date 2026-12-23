import { createFileRoute } from "@tanstack/react-router";
import { guardStep, ProfileStep } from "#/features/onboarding/index.ts";

export const Route = createFileRoute("/onboarding/profile")({
  beforeLoad: ({ context }) => guardStep(context.me, "profile"),
  component: ProfileStep,
});
