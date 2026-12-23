import { createFileRoute } from "@tanstack/react-router";
import { guardStep, InviteStep } from "#/features/onboarding/index.ts";

export const Route = createFileRoute("/onboarding/invite")({
  beforeLoad: ({ context }) => guardStep(context.me, "invite"),
  component: InviteStep,
});
