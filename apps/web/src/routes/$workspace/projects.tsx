import { createFileRoute } from "@tanstack/react-router";
import { ProjectsPage } from "#/features/projects/index.ts";

export const Route = createFileRoute("/$workspace/projects")({
  head: () => ({ meta: [{ title: "Projects · Clyra" }] }),
  component: () => <ProjectsPage />,
});
