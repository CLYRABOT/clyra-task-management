import { createFileRoute } from "@tanstack/react-router";
import { TeamsPage } from "#/features/settings/index.ts";

export const Route = createFileRoute("/$workspace/settings/teams/")({
  head: () => ({ meta: [{ title: "Teams · Settings · Clyra" }] }),
  component: TeamsPage,
});
