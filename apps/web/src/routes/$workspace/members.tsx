import { createFileRoute, redirect } from "@tanstack/react-router";

/** Old address of the members list: it lives in Settings now. */
export const Route = createFileRoute("/$workspace/members")({
  beforeLoad: ({ params }) => {
    throw redirect({ to: "/$workspace/settings/members", params });
  },
});
