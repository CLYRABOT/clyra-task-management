import { createFileRoute } from "@tanstack/react-router";
import { CyclesPage } from "#/features/cycles/index.ts";

export const Route = createFileRoute("/$workspace/team/$teamKey/cycles")({
  head: ({ params }) => ({ meta: [{ title: `${params.teamKey.toUpperCase()} cycles · Clyra` }] }),
  component: TeamCyclesRoute,
});

function TeamCyclesRoute() {
  const { teamKey } = Route.useParams();
  return <CyclesPage teamKey={teamKey} />;
}
