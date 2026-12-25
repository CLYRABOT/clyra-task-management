/**
 * A team's Access & permissions (Batch 3 T2): who may join on their own, who may add and
 * remove members, and who may change workflow, labels and cycles. Owners and admins edit it.
 */
import type { SyncedTeam, TeamJoinPolicy, TeamPermission } from "@clyra/domain";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@clyra/ui/components/select";
import { toast } from "@clyra/ui/components/sonner";
import { useId } from "react";
import { type TeamPatch, type TeamPermissions, updateTeam } from "#/features/issues/index.ts";
import { SettingsSection } from "#/shared/components/settings-frame.tsx";
import { useCurrentWorkspace } from "#/shared/lib/use-workspace.ts";
import { TeamSettingsFrame } from "../components/team-settings-frame.tsx";

export function TeamAccessPage({ teamKey }: { teamKey: string }) {
  return (
    <TeamSettingsFrame teamKey={teamKey}>
      {(team, can) => <Access team={team} can={can} />}
    </TeamSettingsFrame>
  );
}

function Row<T extends string>({
  label,
  hint,
  value,
  options,
  disabled,
  onChange,
}: {
  label: string;
  hint: string;
  value: T;
  options: { value: T; label: string }[];
  disabled: boolean;
  onChange: (v: T) => void;
}) {
  const id = useId();
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
      <div className="min-w-0 flex-1">
        <p id={id} className="text-[13px] font-medium">
          {label}
        </p>
        <p className="mt-0.5 text-[12px] text-muted-foreground">{hint}</p>
      </div>
      <Select value={value} onValueChange={(v) => onChange(v as T)} disabled={disabled}>
        <SelectTrigger aria-labelledby={id} className="w-56 text-[13px]">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {options.map((o) => (
            <SelectItem key={o.value} value={o.value}>
              {o.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

const WHO: { value: TeamPermission; label: string }[] = [
  { value: "members", label: "All team members" },
  { value: "owners", label: "Team owners and admins" },
];

function Access({ team, can }: { team: SyncedTeam; can: TeamPermissions }) {
  const workspace = useCurrentWorkspace();
  const save = (patch: TeamPatch) =>
    void updateTeam(workspace.id, team.id, patch).catch((e: unknown) =>
      toast.error(e instanceof Error ? e.message : "Couldn't save"),
    );
  return (
    <>
      {!can.manage && can.settings && (
        <p className="rounded-lg border bg-subtle px-4 py-3 text-[13px] text-muted-foreground">
          Only owners of {team.name} and workspace admins can change access.
        </p>
      )}
      <SettingsSection title="Membership">
        <div className="divide-y rounded-lg border">
          <Row<TeamJoinPolicy>
            label="Who can join"
            hint={
              team.private
                ? "Private teams are invite-only."
                : "Open teams let any workspace member join from the team's menu."
            }
            value={team.private ? "invite" : team.joinPolicy}
            options={[
              { value: "open", label: "Any workspace member" },
              { value: "invite", label: "Only people who are added" },
            ]}
            disabled={!can.manage || team.private}
            onChange={(joinPolicy) => save({ joinPolicy })}
          />
          <Row<TeamPermission>
            label="Who can add and remove members"
            hint="Team owners and workspace admins always can."
            value={team.memberManage}
            options={WHO}
            disabled={!can.manage}
            onChange={(memberManage) => save({ memberManage })}
          />
        </div>
      </SettingsSection>
      <SettingsSection title="Permissions">
        <div className="divide-y rounded-lg border">
          <Row<TeamPermission>
            label="Who can change team settings"
            hint="Statuses, team labels, cycles and sub-issue rules."
            value={team.settingsManage}
            options={WHO}
            disabled={!can.manage}
            onChange={(settingsManage) => save({ settingsManage })}
          />
        </div>
      </SettingsSection>
    </>
  );
}
