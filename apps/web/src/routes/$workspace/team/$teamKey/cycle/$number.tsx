import { createFileRoute, notFound } from "@tanstack/react-router";
import { CyclePage } from "#/features/cycles/index.ts";

export const Route = createFileRoute("/$workspace/team/$teamKey/cycle/$number")({
  head: ({ params }) => ({
    meta: [{ title: `${params.teamKey.toUpperCase()} cycle ${params.number} · Clyra` }],
  }),
  beforeLoad: ({ params }) => {
    if (!/^[1-9]\d{0,5}$/.test(params.number)) throw notFound();
  },
  component: CycleRoute,
});

function CycleRoute() {
  const { teamKey, number } = Route.useParams();
  return <CyclePage teamKey={teamKey} number={Number(number)} />;
}
