import { createFileRoute } from "@tanstack/react-router";
import { TeamAccessPage } from "#/features/settings/index.ts";

export const Route = createFileRoute("/$workspace/settings/teams/$teamKey/access")({
  head: ({ params }) => ({
    meta: [{ title: `Access · ${params.teamKey.toUpperCase()} · Settings · Clyra` }],
  }),
  component: TeamAccessPageRoute,
});

function TeamAccessPageRoute() {
  const { teamKey } = Route.useParams();
  return <TeamAccessPage teamKey={teamKey} />;
}
