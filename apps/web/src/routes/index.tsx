import { createFileRoute, redirect } from "@tanstack/react-router";
import { meQuery, stepPath } from "#/shared/lib/queries.ts";

export const Route = createFileRoute("/")({
  ssr: false,
  beforeLoad: async ({ context }) => {
    const me = await context.queryClient.fetchQuery(meQuery);
    if (!me) throw redirect({ to: "/login" });
    throw redirect({ href: stepPath(me) });
  },
});
