import { createFileRoute } from "@tanstack/react-router";
import { SettingsLayout } from "#/features/settings/index.ts";

export const Route = createFileRoute("/$workspace/settings")({
  staticData: { shell: "settings" },
  component: SettingsLayout,
});
