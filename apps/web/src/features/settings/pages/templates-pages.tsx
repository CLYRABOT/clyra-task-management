/** Settings → Documents: Templates and a team's Templates tab (DOC16), and Document sharing (DOC20). */
import { DocumentSharingSettings, DocumentTemplateList } from "#/features/documents/index.ts";
import { SettingsFrame } from "#/shared/components/settings-frame.tsx";
import { useCurrentWorkspace } from "#/shared/lib/use-workspace.ts";
import { AdminOnly } from "../components/admin-only.tsx";
import { TeamSettingsFrame } from "../components/team-settings-frame.tsx";

export function DocumentSharingSettingsPage() {
  return (
    <AdminOnly title="Document sharing">
      <SettingsFrame title="Document sharing" wide>
        <DocumentSharingSettings />
      </SettingsFrame>
    </AdminOnly>
  );
}

export function DocumentTemplatesSettingsPage() {
  const workspace = useCurrentWorkspace();
  return (
    <SettingsFrame title="Document templates" wide>
      <DocumentTemplateList
        workspaceId={workspace.id}
        teamId={null}
        canEdit={workspace.role !== "guest"}
      />
    </SettingsFrame>
  );
}

export function TeamTemplatesPage({ teamKey }: { teamKey: string }) {
  const workspace = useCurrentWorkspace();
  return (
    <TeamSettingsFrame teamKey={teamKey} wide>
      {(team, can) => (
        <DocumentTemplateList
          workspaceId={workspace.id}
          teamId={team.id}
          // Members of the team write its documents, so they keep its templates too.
          canEdit={!team.retiredAt && (can.role !== null || workspace.role !== "guest")}
        />
      )}
    </TeamSettingsFrame>
  );
}
