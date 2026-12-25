import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { ViewPage } from "#/features/views/index.ts";

const search = z.object({ f: z.string().max(8000).optional().catch(undefined) });

export const Route = createFileRoute("/$workspace/view/$viewId")({
  validateSearch: search,
  head: () => ({ meta: [{ title: "View · Clyra" }] }),
  component: function ViewRoute() {
    const { viewId } = Route.useParams();
    const { f } = Route.useSearch();
    const navigate = Route.useNavigate();
    return (
      <ViewPage
        viewId={viewId}
        f={f}
        onFilterChange={(next) => void navigate({ search: { f: next }, replace: true })}
      />
    );
  },
});
