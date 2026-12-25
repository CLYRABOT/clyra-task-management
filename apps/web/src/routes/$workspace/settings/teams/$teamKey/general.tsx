import { createFileRoute } from "@tanstack/react-router";
import { TeamGeneralPage } from "#/features/settings/index.ts";

export const Route = createFileRoute("/$workspace/settings/teams/$teamKey/general")({
  head: ({ params }) => ({
    meta: [{ title: `General · ${params.teamKey.toUpperCase()} · Settings · Clyra` }],
  }),
  component: TeamGeneralPageRoute,
});

function TeamGeneralPageRoute() {
  const { teamKey } = Route.useParams();
  return <TeamGeneralPage teamKey={teamKey} />;
}
