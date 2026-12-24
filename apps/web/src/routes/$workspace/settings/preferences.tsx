import { createFileRoute } from "@tanstack/react-router";
import { PreferencesPage } from "#/features/settings/index.ts";

export const Route = createFileRoute("/$workspace/settings/preferences")({
  head: () => ({ meta: [{ title: "Preferences · Settings · Clyra" }] }),
  component: PreferencesPage,
});
