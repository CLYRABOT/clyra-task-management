import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { ViewsPage } from "#/features/views/index.ts";

const search = z.object({
  tab: z.enum(["issues", "projects", "initiatives", "dashboards"]).optional().catch(undefined),
});

export const Route = createFileRoute("/$workspace/views")({
  validateSearch: search,
  head: () => ({ meta: [{ title: "Views · Clyra" }] }),
  component: function ViewsRoute() {
    const { tab } = Route.useSearch();
    return <ViewsPage tab={tab ?? "issues"} />;
  },
});
