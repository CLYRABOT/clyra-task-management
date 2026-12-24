import { createFileRoute, redirect } from "@tanstack/react-router";

/** Team settings moved into settings mode; old links land on the new page. */
export const Route = createFileRoute("/$workspace/team/$teamKey/settings")({
  beforeLoad: ({ params }) => {
    throw redirect({ to: "/$workspace/settings/teams/$teamKey", params, replace: true });
  },
});
