import { createFileRoute } from "@tanstack/react-router";
import { DocumentSharingSettingsPage } from "#/features/settings/index.ts";

export const Route = createFileRoute("/$workspace/settings/document-sharing")({
  head: () => ({ meta: [{ title: "Document sharing · Settings · Clyra" }] }),
  component: DocumentSharingSettingsPage,
});
