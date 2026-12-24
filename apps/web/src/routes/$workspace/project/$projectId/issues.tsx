import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { ProjectPage } from "#/features/projects/index.ts";

const search = z.object({ milestone: z.string().max(64).optional().catch(undefined) });

export const Route = createFileRoute("/$workspace/project/$projectId/issues")({
  validateSearch: search,
  head: () => ({ meta: [{ title: "Project issues · Clyra" }] }),
  component: function ProjectIssuesRoute() {
    const { projectId } = Route.useParams();
    const { milestone } = Route.useSearch();
    return <ProjectPage projectId={projectId} tab="issues" milestone={milestone} />;
  },
});
