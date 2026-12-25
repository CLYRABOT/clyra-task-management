import { createFileRoute } from "@tanstack/react-router";
import { DocumentTemplatesSettingsPage } from "#/features/settings/index.ts";

export const Route = createFileRoute("/$workspace/settings/document-templates")({
  head: () => ({ meta: [{ title: "Document templates · Settings · Clyra" }] }),
  component: DocumentTemplatesSettingsPage,
});
