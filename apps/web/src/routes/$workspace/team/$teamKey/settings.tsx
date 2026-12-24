import { createFileRoute } from "@tanstack/react-router";
import { TeamSettingsPage } from "#/features/teams/index.ts";

export const Route = createFileRoute("/$workspace/team/$teamKey/settings")({
  head: ({ params }) => ({ meta: [{ title: `${params.teamKey.toUpperCase()} settings · Clyra` }] }),
  component: TeamSettingsRoute,
});

function TeamSettingsRoute() {
  const { teamKey } = Route.useParams();
  return <TeamSettingsPage teamKey={teamKey} />;
}
