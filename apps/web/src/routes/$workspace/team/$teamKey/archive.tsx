import { createFileRoute } from "@tanstack/react-router";
import { TeamArchivePage } from "#/features/issues/index.ts";

export const Route = createFileRoute("/$workspace/team/$teamKey/archive")({
  head: ({ params }) => ({ meta: [{ title: `${params.teamKey.toUpperCase()} archive · Clyra` }] }),
  component: TeamArchiveRoute,
});

function TeamArchiveRoute() {
  const { teamKey } = Route.useParams();
  return <TeamArchivePage teamKey={teamKey} />;
}
