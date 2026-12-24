import { createFileRoute } from "@tanstack/react-router";
import { ProjectLabelsPage } from "#/features/settings/index.ts";

export const Route = createFileRoute("/$workspace/settings/project-labels")({
  head: () => ({ meta: [{ title: "Project labels · Settings · Clyra" }] }),
  component: ProjectLabelsPage,
});
