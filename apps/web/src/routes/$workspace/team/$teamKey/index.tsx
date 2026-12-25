import { createFileRoute } from "@tanstack/react-router";
import { TeamHomePage } from "#/features/team-home/index.ts";

export const Route = createFileRoute("/$workspace/team/$teamKey/")({
  head: ({ params }) => ({ meta: [{ title: `${params.teamKey.toUpperCase()} · Clyra` }] }),
  validateSearch: (s: Record<string, unknown>): { tab?: "members" } =>
    s.tab === "members" ? { tab: "members" } : {},
  component: TeamHomeRoute,
});

function TeamHomeRoute() {
  const { teamKey } = Route.useParams();
  const { tab } = Route.useSearch();
  return <TeamHomePage teamKey={teamKey} tab={tab ?? "overview"} />;
}
