import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { InboxPage } from "#/features/inbox/index.ts";

const search = z.object({
  // The selected row: `issue:<id>`, `project:<id>` or `initiative:<id>`.
  item: z.string().max(80).optional().catch(undefined),
});

export const Route = createFileRoute("/$workspace/inbox")({
  validateSearch: search,
  head: () => ({ meta: [{ title: "Inbox · Clyra" }] }),
  component: function InboxRoute() {
    const { item } = Route.useSearch();
    return <InboxPage selected={item} />;
  },
});
