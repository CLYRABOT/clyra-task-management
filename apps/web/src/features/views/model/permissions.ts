/** Who may change a view, as the server decides it (D32): the client hides what it would refuse. */
import type { SyncedTeamMember, SyncedView } from "@clyra/domain";

export function canEditView(
  view: Pick<SyncedView, "scope" | "ownerId" | "teamId">,
  viewer: { id: string; role: string; teamMembers: readonly SyncedTeamMember[] },
): boolean {
  if (view.ownerId === viewer.id) return true;
  if (view.scope === "personal") return false;
  if (viewer.role === "owner" || viewer.role === "admin") return true;
  return (
    view.scope === "team" &&
    viewer.teamMembers.some(
      (m) => m.teamId === view.teamId && m.principalId === viewer.id && m.role === "owner",
    )
  );
}
