import { useParams } from "@tanstack/react-router";
import type { Me } from "./queries.ts";
import { useMe } from "./use-me.ts";

export type CurrentWorkspace = Me["workspaces"][number];

/** The workspace in the URL (`/$workspace/…`). Only for routes under the workspace layout. */
export function useCurrentWorkspace(): CurrentWorkspace {
  const me = useMe();
  const { workspace: urlKey } = useParams({ strict: false });
  const workspace = me.workspaces.find((w) => w.urlKey === urlKey);
  if (!workspace) throw new Error("useCurrentWorkspace() used outside a workspace route");
  return workspace;
}
