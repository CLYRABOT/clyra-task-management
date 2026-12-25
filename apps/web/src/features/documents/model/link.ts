/** Link props for a document page: a readable slug that still finds the document by id. */
import { documentSlug } from "@clyra/domain";

export function documentPath(workspaceKey: string, doc: { id: string; title: string }) {
  return {
    to: "/$workspace/document/$slugId" as const,
    params: { workspace: workspaceKey, slugId: documentSlug(doc) },
  };
}
