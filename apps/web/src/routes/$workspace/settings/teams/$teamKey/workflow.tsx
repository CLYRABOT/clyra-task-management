import { createFileRoute } from "@tanstack/react-router";
import { TeamWorkflowPage } from "#/features/settings/index.ts";

export const Route = createFileRoute("/$workspace/settings/teams/$teamKey/workflow")({
  head: ({ params }) => ({
    meta: [{ title: `Workflow · ${params.teamKey.toUpperCase()} · Settings · Clyra` }],
  }),
  component: TeamWorkflowPageRoute,
});

function TeamWorkflowPageRoute() {
  const { teamKey } = Route.useParams();
  return <TeamWorkflowPage teamKey={teamKey} />;
}
