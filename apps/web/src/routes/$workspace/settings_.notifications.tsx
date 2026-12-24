import { createFileRoute } from "@tanstack/react-router";
import { NotificationSettingsPage } from "#/features/inbox/index.ts";

export const Route = createFileRoute("/$workspace/settings_/notifications")({
  head: () => ({ meta: [{ title: "Notification settings · Clyra" }] }),
  component: NotificationSettingsPage,
});
