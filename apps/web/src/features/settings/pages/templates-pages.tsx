/** Settings → Documents → Templates, and a team's Templates tab (DOC16). */
import { DocumentTemplateList } from "#/features/documents/index.ts";
import { SettingsFrame } from "#/shared/components/settings-frame.tsx";
import { useCurrentWorkspace } from "#/shared/lib/use-workspace.ts";
import { TeamSettingsFrame } from "../components/team-settings-frame.tsx";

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
