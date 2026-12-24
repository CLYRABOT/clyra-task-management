import { createFileRoute } from "@tanstack/react-router";
import { InitiativePage } from "#/features/initiatives/index.ts";

export const Route = createFileRoute("/$workspace/initiative/$initiativeId")({
  head: () => ({ meta: [{ title: "Initiative · Clyra" }] }),
  component: function InitiativeRoute() {
    const { initiativeId } = Route.useParams();
    return <InitiativePage initiativeId={initiativeId} />;
  },
});
