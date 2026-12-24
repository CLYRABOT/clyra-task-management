import { createFileRoute } from "@tanstack/react-router";
import { ProjectStatusesPage } from "#/features/settings/index.ts";

export const Route = createFileRoute("/$workspace/settings/project-statuses")({
  head: () => ({ meta: [{ title: "Project statuses · Settings · Clyra" }] }),
  component: ProjectStatusesPage,
});
