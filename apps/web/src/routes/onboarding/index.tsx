import { createFileRoute, redirect } from "@tanstack/react-router";
import { stepPath } from "#/shared/lib/queries.ts";

export const Route = createFileRoute("/onboarding/")({
  beforeLoad: ({ context }) => {
    throw redirect({ href: stepPath(context.me) });
  },
});
