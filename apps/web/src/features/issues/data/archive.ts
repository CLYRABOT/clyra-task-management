import type { SyncedIssue, SyncedProject } from "@clyra/domain";
import { queryOptions } from "@tanstack/react-query";
import { api } from "#/shared/lib/api.ts";

export type TeamArchive = {
  archivedIssues: SyncedIssue[];
  deletedIssues: SyncedIssue[];
  deletedProjects: SyncedProject[];
};

/** Archived and recently deleted work isn't in the replica; the archive page asks for it. */
export const teamArchiveQuery = (workspaceId: string, teamId: string) =>
  queryOptions({
    queryKey: ["team-archive", workspaceId, teamId],
    queryFn: () => api<TeamArchive>(`/api/v1/workspaces/${workspaceId}/teams/${teamId}/archive`),
  });

const post = (path: string) => api(path, { method: "POST" });

export const archiveIssue = (workspaceId: string, issueId: string) =>
  post(`/api/v1/workspaces/${workspaceId}/issues/${issueId}/archive`);
export const unarchiveIssue = (workspaceId: string, issueId: string) =>
  post(`/api/v1/workspaces/${workspaceId}/issues/${issueId}/unarchive`);
export const restoreIssue = (workspaceId: string, issueId: string) =>
  post(`/api/v1/workspaces/${workspaceId}/issues/${issueId}/restore`);
export const restoreProject = (workspaceId: string, projectId: string) =>
  post(`/api/v1/workspaces/${workspaceId}/projects/${projectId}/restore`);
