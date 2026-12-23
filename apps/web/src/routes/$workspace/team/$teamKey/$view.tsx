import { createFileRoute, notFound } from "@tanstack/react-router";
import { type IssueLayout, isIssueView, TeamIssuesPage } from "#/features/issues/index.ts";

export const Route = createFileRoute("/$workspace/team/$teamKey/$view")({
  head: ({ params }) => ({ meta: [{ title: `${params.teamKey.toUpperCase()} issues · Clyra` }] }),
  validateSearch: (s: Record<string, unknown>): { layout?: IssueLayout } =>
    s.layout === "list" || s.layout === "board" ? { layout: s.layout } : {},
  beforeLoad: ({ params }) => {
    if (!isIssueView(params.view)) throw notFound();
  },
  component: TeamIssuesRoute,
});

function TeamIssuesRoute() {
  const { teamKey, view } = Route.useParams();
  const { layout } = Route.useSearch();
  if (!isIssueView(view)) return null;
  return <TeamIssuesPage teamKey={teamKey} view={view} layout={layout ?? "board"} />;
}
