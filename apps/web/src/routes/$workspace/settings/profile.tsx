import { createFileRoute } from "@tanstack/react-router";
import { ProfilePage } from "#/features/settings/index.ts";

export const Route = createFileRoute("/$workspace/settings/profile")({
  head: () => ({ meta: [{ title: "Profile · Settings · Clyra" }] }),
  component: ProfilePage,
});
