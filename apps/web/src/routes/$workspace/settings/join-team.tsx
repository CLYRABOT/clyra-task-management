import { createFileRoute } from "@tanstack/react-router";
import { JoinTeamPage } from "#/features/settings/index.ts";

export const Route = createFileRoute("/$workspace/settings/join-team")({
  head: () => ({ meta: [{ title: "Join or create a team · Clyra" }] }),
  component: JoinTeamPage,
});
