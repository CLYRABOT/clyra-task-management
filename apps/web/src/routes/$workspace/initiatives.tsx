import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { InitiativesPage } from "#/features/initiatives/index.ts";

const search = z.object({
  tab: z.enum(["active", "planned", "completed", "all"]).optional().catch(undefined),
});

export const Route = createFileRoute("/$workspace/initiatives")({
  validateSearch: search,
  head: () => ({ meta: [{ title: "Initiatives · Clyra" }] }),
  component: function InitiativesRoute() {
    const { tab } = Route.useSearch();
    return <InitiativesPage tab={tab ?? "active"} />;
  },
});
