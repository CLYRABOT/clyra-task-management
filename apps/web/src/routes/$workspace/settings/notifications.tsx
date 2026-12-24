import { createFileRoute } from "@tanstack/react-router";
import { NotificationSettingsPage } from "#/features/inbox/index.ts";

export const Route = createFileRoute("/$workspace/settings/notifications")({
  head: () => ({ meta: [{ title: "Notifications · Settings · Clyra" }] }),
  component: NotificationSettingsPage,
});
