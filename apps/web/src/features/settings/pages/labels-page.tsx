import { Button } from "@clyra/ui/components/button";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import {
  archiveLabels,
  convertLabelToGroup,
  createGroupWithLabels,
  createLabel,
  createProjectLabel,
  deleteLabel,
  deleteLabels,
  deleteProjectLabel,
  mergeLabels,
  updateLabel,
  updateProjectLabel,
  useConfigurableTeamIds,
  useLabels,
  useProjectLabels,
  useTeamByKey,
  useTeamPermissions,
  useTeams,
} from "#/features/issues/index.ts";
import { SettingsFrame } from "#/shared/components/settings-frame.tsx";
import { useCurrentWorkspace } from "#/shared/lib/use-workspace.ts";
import {
  type Creating,
  type LabelRow,
  LabelsTable,
  type LabelUsageView,
} from "../components/labels-table.tsx";
import { TeamSettingsFrame } from "../components/team-settings-frame.tsx";
import { type LabelUsage, labelUsageQuery } from "../data/labels.ts";

const usageMap = (rows: LabelUsage[] | undefined) =>
  new Map<string, LabelUsageView>((rows ?? []).map((r) => [r.labelId, r]));

/**
 * The issue-label actions beyond create/edit/delete (bulk delete, archive, merge, groups), the
 * same on the workspace page and a team's page. Usage is refetched after anything that moves
 * labels between issues.
 */
function issueLabelActions(workspaceId: string, refresh: () => Promise<unknown>) {
  return {
    onDeleteMany: (ids: string[]) => deleteLabels(workspaceId, ids).then(refresh),
    onArchive: (ids: string[], archived: boolean) => archiveLabels(workspaceId, ids, archived),
    onMerge: (targetId: string, sourceIds: string[]) =>
      mergeLabels(workspaceId, targetId, sourceIds).then(refresh),
    onConvertToGroup: (id: string) => convertLabelToGroup(workspaceId, id),
    onCreateGroup: (
      group: { name: string; color: string; teamId: string | null },
      labelIds: string[],
    ) => createGroupWithLabels(workspaceId, group, labelIds),
  };
}

/** Usage numbers change as labels are applied: refetch after this page's own edits. */
function useUsage(workspaceId: string) {
  const queryClient = useQueryClient();
  const query = useQuery(labelUsageQuery(workspaceId));
  const refresh = () => queryClient.invalidateQueries(labelUsageQuery(workspaceId));
  return { data: query.data, refresh };
}

/**
 * Settings → Issues → Labels: workspace labels and the labels of every team you can see, with
 * groups. Workspace labels are admins'; team labels anyone on the team but guests (as in the
 * label commands), so members can read the page and edit their teams' labels.
 */
export function IssueLabelsPage() {
  const workspace = useCurrentWorkspace();
  const labels = useLabels(workspace.id);
  const teams = useTeams(workspace.id);
  const usage = useUsage(workspace.id);
  const admin = workspace.role === "owner" || workspace.role === "admin";
  const configurable = useConfigurableTeamIds(workspace.id, workspace.role);
  const may = (l: LabelRow | null) =>
    l === null || !l.teamId ? admin : configurable.has(l.teamId);
  const map = useMemo(() => usageMap(usage.data?.issueLabels), [usage.data]);
  const [creating, setCreating] = useState<Creating>(null);
  return (
    <SettingsFrame
      title="Issue labels"
      wide
      actions={
        admin && (
          <>
            <Button
              variant="outline"
              size="sm"
              className="rounded-full"
              onClick={() => setCreating({ isGroup: true })}
            >
              New group
            </Button>
            <Button
              size="sm"
              className="rounded-full"
              onClick={() => setCreating({ isGroup: false })}
            >
              New label
            </Button>
          </>
        )
      }
    >
      <LabelsTable
        countLabel="Issues"
        labels={labels}
        usage={map}
        teams={teams}
        groups
        creating={creating}
        onCreatingChange={setCreating}
        canEdit={may}
        canDelete={(l) => may(l)}
        onCreate={(input) => createLabel(workspace.id, { ...input, teamId: null })}
        onUpdate={(id, patch) => updateLabel(workspace.id, id, patch)}
        onDelete={(id) => deleteLabel(workspace.id, id).then(usage.refresh)}
        {...issueLabelActions(workspace.id, usage.refresh)}
      />
    </SettingsFrame>
  );
}

/** Settings → Projects → Labels. Any member but guests may add and edit; admins delete. */
export function ProjectLabelsPage() {
  const workspace = useCurrentWorkspace();
  const labels = useProjectLabels(workspace.id);
  const usage = useUsage(workspace.id);
  const admin = workspace.role === "owner" || workspace.role === "admin";
  const map = useMemo(() => usageMap(usage.data?.projectLabels), [usage.data]);
  const [creating, setCreating] = useState<Creating>(null);
  return (
    <SettingsFrame
      title="Project labels"
      wide
      actions={
        workspace.role !== "guest" && (
          <Button
            size="sm"
            className="rounded-full"
            onClick={() => setCreating({ isGroup: false })}
          >
            New label
          </Button>
        )
      }
    >
      <LabelsTable
        countLabel="Projects"
        labels={labels}
        usage={map}
        creating={creating}
        onCreatingChange={setCreating}
        canEdit={() => workspace.role !== "guest"}
        canDelete={() => admin}
        onCreate={async ({ name, color, description }) =>
          createProjectLabel(workspace.id, { name, color, description })
        }
        onUpdate={(id, patch) => updateProjectLabel(workspace.id, id, patch)}
        onDelete={(id) => deleteProjectLabel(workspace.id, id).then(usage.refresh)}
      />
    </SettingsFrame>
  );
}

/** Team settings → Labels: the team's own labels and groups. Anyone on the team but guests edits. */
export function TeamLabelsPage({ teamKey }: { teamKey: string }) {
  const workspace = useCurrentWorkspace();
  const all = useLabels(workspace.id);
  const usage = useUsage(workspace.id);
  const map = useMemo(() => usageMap(usage.data?.issueLabels), [usage.data]);
  const [creating, setCreating] = useState<Creating>(null);
  const team = useTeamByKey(workspace.id, teamKey);
  const may = useTeamPermissions(team, workspace.role).settings;
  return (
    <TeamSettingsFrame
      teamKey={teamKey}
      wide
      actions={() =>
        may && (
          <>
            <Button
              variant="outline"
              size="sm"
              className="rounded-full"
              onClick={() => setCreating({ isGroup: true })}
            >
              New group
            </Button>
            <Button
              size="sm"
              className="rounded-full"
              onClick={() => setCreating({ isGroup: false })}
            >
              New label
            </Button>
          </>
        )
      }
    >
      {(team) => (
        <LabelsTable
          countLabel="Issues"
          labels={all.filter((l) => l.teamId === team.id)}
          usage={map}
          groups
          creating={creating}
          onCreatingChange={setCreating}
          canEdit={() => may}
          canDelete={() => may}
          onCreate={(input) => createLabel(workspace.id, { ...input, teamId: team.id })}
          onUpdate={(id, patch) => updateLabel(workspace.id, id, patch)}
          onDelete={(id) => deleteLabel(workspace.id, id).then(usage.refresh)}
          {...issueLabelActions(workspace.id, usage.refresh)}
        />
      )}
    </TeamSettingsFrame>
  );
}
