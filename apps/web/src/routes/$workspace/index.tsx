import { createFileRoute, redirect } from "@tanstack/react-router";
import { firstTeamKey } from "#/features/issues/index.ts";

export const Route = createFileRoute("/$workspace/")({
  beforeLoad: ({ context, params }) => {
    const teamKey = firstTeamKey(context.workspace.id);
    if (teamKey) {
      throw redirect({
        to: "/$workspace/team/$teamKey/$view",
        params: { workspace: params.workspace, teamKey, view: "all" },
      });
    }
    throw redirect({ to: "/$workspace/my-issues", params });
  },
});
