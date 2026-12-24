import { createFileRoute } from "@tanstack/react-router";
import { InitiativesSettingsPage } from "#/features/settings/index.ts";

export const Route = createFileRoute("/$workspace/settings/initiatives")({
  head: () => ({ meta: [{ title: "Initiatives · Settings · Clyra" }] }),
  component: InitiativesSettingsPage,
});
