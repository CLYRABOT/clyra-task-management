import { createFileRoute } from "@tanstack/react-router";
import { ProjectPage } from "#/features/projects/index.ts";

export const Route = createFileRoute("/$workspace/project/$projectId/")({
  head: () => ({ meta: [{ title: "Project · Clyra" }] }),
  component: function ProjectOverviewRoute() {
    const { projectId } = Route.useParams();
    return <ProjectPage projectId={projectId} tab="overview" />;
  },
});
