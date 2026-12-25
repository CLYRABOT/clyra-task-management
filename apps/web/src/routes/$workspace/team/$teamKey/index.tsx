import { createFileRoute } from "@tanstack/react-router";
import { TeamHomePage } from "#/features/team-home/index.ts";

export const Route = createFileRoute("/$workspace/team/$teamKey/")({
  head: ({ params }) => ({ meta: [{ title: `${params.teamKey.toUpperCase()} · Clyra` }] }),
  validateSearch: (s: Record<string, unknown>): { tab?: "members" | "documents" } =>
    s.tab === "members" || s.tab === "documents" ? { tab: s.tab } : {},
  component: TeamHomeRoute,
});

function TeamHomeRoute() {
  const { teamKey } = Route.useParams();
  const { tab } = Route.useSearch();
  return <TeamHomePage teamKey={teamKey} tab={tab ?? "overview"} />;
}
