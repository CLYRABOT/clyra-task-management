import { createFileRoute } from "@tanstack/react-router";
import { TeamMembersPage } from "#/features/settings/index.ts";

export const Route = createFileRoute("/$workspace/settings/teams/$teamKey/members")({
  head: ({ params }) => ({
    meta: [{ title: `Members · ${params.teamKey.toUpperCase()} · Settings · Clyra` }],
  }),
  component: TeamMembersPageRoute,
});

function TeamMembersPageRoute() {
  const { teamKey } = Route.useParams();
  return <TeamMembersPage teamKey={teamKey} />;
}
