import { createFileRoute } from "@tanstack/react-router";
import { IssuePage } from "#/features/issues/index.ts";

export const Route = createFileRoute("/$workspace/issue/$identifier")({
  head: ({ params }) => ({ meta: [{ title: `${params.identifier.toUpperCase()} · Clyra` }] }),
  component: IssueRoute,
});

function IssueRoute() {
  const { identifier } = Route.useParams();
  return <IssuePage identifier={identifier} />;
}
