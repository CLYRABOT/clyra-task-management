import { createFileRoute } from "@tanstack/react-router";
import { SettingsPage } from "#/features/workspace/index.ts";

export const Route = createFileRoute("/$workspace/settings")({
  head: () => ({ meta: [{ title: "Settings · Clyra" }] }),
  component: SettingsPage,
});
