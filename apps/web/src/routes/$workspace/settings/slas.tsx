import { createFileRoute } from "@tanstack/react-router";
import { SlasSettingsPage } from "#/features/settings/index.ts";

export const Route = createFileRoute("/$workspace/settings/slas")({
  head: () => ({ meta: [{ title: "SLAs · Settings · Clyra" }] }),
  component: SlasSettingsPage,
});
