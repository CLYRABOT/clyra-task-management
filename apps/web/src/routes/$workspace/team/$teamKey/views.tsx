import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { ViewsPage } from "#/features/views/index.ts";

const search = z.object({
  tab: z.enum(["issues", "projects", "initiatives"]).optional().catch(undefined),
});

export const Route = createFileRoute("/$workspace/team/$teamKey/views")({
  validateSearch: search,
  head: ({ params }) => ({ meta: [{ title: `${params.teamKey.toUpperCase()} views · Clyra` }] }),
  component: function TeamViewsRoute() {
    const { teamKey } = Route.useParams();
    const { tab } = Route.useSearch();
    return <ViewsPage tab={tab ?? "issues"} teamKey={teamKey} />;
  },
});
