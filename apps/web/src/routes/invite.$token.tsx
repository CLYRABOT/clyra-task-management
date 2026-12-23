import { createFileRoute } from "@tanstack/react-router";
import { InvitePage } from "#/features/invitations/index.ts";

export const Route = createFileRoute("/invite/$token")({
  ssr: false,
  head: () => ({ meta: [{ title: "Invitation · Clyra" }] }),
  component: function Invite() {
    const { token } = Route.useParams();
    return <InvitePage token={token} />;
  },
});
