import { createFileRoute } from "@tanstack/react-router";
import { ProjectPage } from "#/features/projects/index.ts";

export const Route = createFileRoute("/$workspace/project/$projectId/activity")({
  head: () => ({ meta: [{ title: "Project activity · Clyra" }] }),
  component: function ProjectActivityRoute() {
    const { projectId } = Route.useParams();
    return <ProjectPage projectId={projectId} tab="activity" />;
  },
});
