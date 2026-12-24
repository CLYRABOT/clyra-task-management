import { createFileRoute } from "@tanstack/react-router";
import { NewTeamPage } from "#/features/settings/index.ts";

export const Route = createFileRoute("/$workspace/settings/new-team")({
  head: () => ({ meta: [{ title: "Create a new team · Clyra" }] }),
  component: NewTeamPage,
});
