import { createFileRoute } from "@tanstack/react-router";
import { ProjectsPage } from "#/features/projects/index.ts";

export const Route = createFileRoute("/$workspace/team/$teamKey/projects")({
  head: ({ params }) => ({
    meta: [{ title: `${params.teamKey.toUpperCase()} projects · Clyra` }],
  }),
  component: TeamProjectsRoute,
});

function TeamProjectsRoute() {
  const { teamKey } = Route.useParams();
  return <ProjectsPage teamKey={teamKey} />;
}
