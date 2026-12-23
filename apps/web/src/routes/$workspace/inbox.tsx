import { createFileRoute } from "@tanstack/react-router";
import { InboxPage } from "#/features/workspace/index.ts";

export const Route = createFileRoute("/$workspace/inbox")({
  head: () => ({ meta: [{ title: "Inbox · Clyra" }] }),
  component: InboxPage,
});
