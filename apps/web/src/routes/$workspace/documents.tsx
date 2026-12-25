import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { DocumentsPage } from "#/features/documents/index.ts";

const search = z.object({
  tab: z.enum(["recent", "mine", "shared", "workspace"]).optional().catch(undefined),
});

export const Route = createFileRoute("/$workspace/documents")({
  validateSearch: search,
  head: () => ({ meta: [{ title: "Documents · Clyra" }] }),
  component: function DocumentsRoute() {
    const { tab } = Route.useSearch();
    return <DocumentsPage tab={tab ?? "recent"} />;
  },
});
