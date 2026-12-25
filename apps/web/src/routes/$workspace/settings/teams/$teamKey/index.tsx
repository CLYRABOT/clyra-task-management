import { createFileRoute } from "@tanstack/react-router";
import { TeamOverviewPage } from "#/features/settings/index.ts";

export const Route = createFileRoute("/$workspace/settings/teams/$teamKey/")({
  head: ({ params }) => ({
    meta: [{ title: `${params.teamKey.toUpperCase()} · Settings · Clyra` }],
  }),
  component: TeamOverviewPageRoute,
});

function TeamOverviewPageRoute() {
  const { teamKey } = Route.useParams();
  return <TeamOverviewPage teamKey={teamKey} />;
}
