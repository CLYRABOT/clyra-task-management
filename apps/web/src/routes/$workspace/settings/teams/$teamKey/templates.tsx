import { createFileRoute } from "@tanstack/react-router";
import { TeamTemplatesPage } from "#/features/settings/index.ts";

export const Route = createFileRoute("/$workspace/settings/teams/$teamKey/templates")({
  head: ({ params }) => ({
    meta: [{ title: `Templates · ${params.teamKey.toUpperCase()} · Settings · Clyra` }],
  }),
  component: TeamTemplatesPageRoute,
});

function TeamTemplatesPageRoute() {
  const { teamKey } = Route.useParams();
  return <TeamTemplatesPage teamKey={teamKey} />;
}
