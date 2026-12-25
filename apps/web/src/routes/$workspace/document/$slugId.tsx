import { createFileRoute } from "@tanstack/react-router";
import { DocumentPage, PublicDocumentView } from "#/features/documents/index.ts";

export const Route = createFileRoute("/$workspace/document/$slugId")({
  // Document pages, published ones included, stay out of search engines (DOC21).
  head: () => ({
    meta: [{ title: "Document · Clyra" }, { name: "robots", content: "noindex, nofollow" }],
  }),
  component: function DocumentRoute() {
    const { slugId, workspace } = Route.useParams();
    const { outsider } = Route.useRouteContext();
    if (outsider) return <PublicDocumentView workspaceKey={workspace} slugId={slugId} chrome />;
    return <DocumentPage slugId={slugId} />;
  },
});
