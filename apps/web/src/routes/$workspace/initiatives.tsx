import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { InitiativesPage } from "#/features/initiatives/index.ts";

const search = z.object({
  // "completed" was a tab once; old links still open, as All filtered to completed.
  tab: z.enum(["active", "planned", "all", "completed"]).optional().catch(undefined),
});

export const Route = createFileRoute("/$workspace/initiatives")({
  validateSearch: search,
  head: () => ({ meta: [{ title: "Initiatives · Clyra" }] }),
  component: function InitiativesRoute() {
    const { tab } = Route.useSearch();
    return (
      <InitiativesPage
        tab={tab === "completed" ? "all" : (tab ?? "active")}
        legacyCompleted={tab === "completed"}
      />
    );
  },
});
