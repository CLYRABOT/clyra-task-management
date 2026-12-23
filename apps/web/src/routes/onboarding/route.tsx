import { createFileRoute, Outlet } from "@tanstack/react-router";
import { requireSession } from "#/features/auth/index.ts";
import { OnboardingLayout } from "#/features/onboarding/index.ts";

export const Route = createFileRoute("/onboarding")({
  ssr: false,
  head: () => ({ meta: [{ title: "Get started · Clyra" }] }),
  beforeLoad: async ({ context }) => ({ me: await requireSession(context.queryClient) }),
  component: () => (
    <OnboardingLayout>
      <Outlet />
    </OnboardingLayout>
  ),
});
