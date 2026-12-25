import { createFileRoute } from "@tanstack/react-router";
import { ViewPage } from "#/features/views/index.ts";

export const Route = createFileRoute("/$workspace/view/$viewId")({
  head: () => ({ meta: [{ title: "View · Clyra" }] }),
  component: function ViewRoute() {
    const { viewId } = Route.useParams();
    return <ViewPage viewId={viewId} />;
  },
});
