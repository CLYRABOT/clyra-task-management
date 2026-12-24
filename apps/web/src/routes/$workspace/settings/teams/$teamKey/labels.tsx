import { createFileRoute } from "@tanstack/react-router";
import { TeamLabelsPage } from "#/features/settings/index.ts";

export const Route = createFileRoute("/$workspace/settings/teams/$teamKey/labels")({
  head: ({ params }) => ({
    meta: [{ title: `Labels · ${params.teamKey.toUpperCase()} · Settings · Clyra` }],
  }),
  component: TeamLabelsPageRoute,
});

function TeamLabelsPageRoute() {
  const { teamKey } = Route.useParams();
  return <TeamLabelsPage teamKey={teamKey} />;
}
