import { createFileRoute } from "@tanstack/react-router";
import { WorkspaceSettingsPage } from "#/features/settings/index.ts";

export const Route = createFileRoute("/$workspace/settings/workspace")({
  head: () => ({ meta: [{ title: "Workspace · Settings · Clyra" }] }),
  component: WorkspaceSettingsPage,
});
