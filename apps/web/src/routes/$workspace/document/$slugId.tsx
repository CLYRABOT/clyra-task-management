import { createFileRoute } from "@tanstack/react-router";
import { DocumentPage } from "#/features/documents/index.ts";

export const Route = createFileRoute("/$workspace/document/$slugId")({
  head: () => ({ meta: [{ title: "Document · Clyra" }] }),
  component: function DocumentRoute() {
    const { slugId } = Route.useParams();
    return <DocumentPage slugId={slugId} />;
  },
});
