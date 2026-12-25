/**
 * A team's Access & permissions (Batch 3 T2): who may join on their own, who may add and
 * remove members, and who may change workflow, labels and cycles. Owners and admins edit it.
 */
import type { SyncedTeam, TeamJoinPolicy, TeamPermission } from "@clyra/domain";
import { Button } from "@clyra/ui/components/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@clyra/ui/components/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@clyra/ui/components/select";
import { toast } from "@clyra/ui/components/sonner";
import { useId, useState } from "react";
import { type TeamPatch, type TeamPermissions, updateTeam } from "#/features/issues/index.ts";
import { SettingsSection } from "#/shared/components/settings-frame.tsx";
import { ApiError, api } from "#/shared/lib/api.ts";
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
      <Visibility team={team} disabled={!can.manage} />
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
      <TeamDocuments team={team} disabled={!can.manage} />
    </>
  );
}

/**
 * The team's document link policy (DOC12). Saved on the server, which also withdraws documents
 * from people who had them only by link; the team row comes back through sync.
 */
function TeamDocuments({ team, disabled }: { team: SyncedTeam; disabled: boolean }) {
  const workspace = useCurrentWorkspace();
  const save = (body: { docLinkSharing?: boolean; docLinkSharers?: TeamPermission }) =>
    void api(`/api/v1/workspaces/${workspace.id}/teams/${team.id}/document-sharing`, {
      method: "PATCH",
      body,
    }).catch((e: unknown) => toast.error(e instanceof ApiError ? e.message : "Couldn't save"));
  return (
    <SettingsSection title="Documents">
      <div className="divide-y rounded-lg border">
        <Row<"on" | "off">
          label="Share documents by link"
          hint={
            team.docLinkSharing
              ? "Workspace members outside the team can open a team document from its link, when the document allows it."
              : "Links to the team's documents don't work. Turning this back on restores each document's link setting."
          }
          value={team.docLinkSharing ? "on" : "off"}
          options={[
            { value: "on", label: "Allowed" },
            { value: "off", label: "Turned off" },
          ]}
          disabled={disabled}
          onChange={(v) => save({ docLinkSharing: v === "on" })}
        />
        <Row<TeamPermission>
          label="Who can share workspace links"
          hint="Who may change a team document's link access. Workspace admins always can."
          value={team.docLinkSharers}
          options={[
            { value: "members", label: "Anyone who can edit" },
            { value: "owners", label: "Team owners and admins" },
          ]}
          disabled={disabled || !team.docLinkSharing}
          onChange={(docLinkSharers) => save({ docLinkSharers })}
        />
      </div>
    </SettingsSection>
  );
}

/** Make private / make public (T7): the server does the cleanup; sync brings the result back. */
function Visibility({ team, disabled }: { team: SyncedTeam; disabled: boolean }) {
  const workspace = useCurrentWorkspace();
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const next = !team.private;
  const apply = () => {
    setBusy(true);
    api(`/api/v1/workspaces/${workspace.id}/teams/${team.id}/visibility`, {
      method: "PUT",
      body: { private: next },
    })
      .then(() =>
        toast.success(next ? `${team.name} is now private` : `${team.name} is now public`),
      )
      .catch((e) => toast.error(e instanceof ApiError ? e.message : "Couldn't change visibility"))
      .finally(() => {
        setBusy(false);
        setConfirm(false);
      });
  };
  return (
    <SettingsSection title="Visibility">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border px-4 py-3">
        <div className="min-w-0 flex-1">
          <p className="text-[13px] font-medium">{team.private ? "Private team" : "Public team"}</p>
          <p className="mt-0.5 text-[12px] text-muted-foreground">
            {team.private
              ? "Only team members see this team and its issues."
              : "Everyone in the workspace except guests sees this team and its issues."}
          </p>
        </div>
        <Button
          variant="outline"
          size="sm"
          className="h-8 text-[13px]"
          disabled={disabled}
          onClick={() => setConfirm(true)}
        >
          {team.private ? "Make public" : "Make private"}
        </Button>
      </div>
      <Dialog open={confirm} onOpenChange={setConfirm}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>
              {next ? `Make ${team.name} private?` : `Make ${team.name} public?`}
            </DialogTitle>
            <DialogDescription>
              {next
                ? "Only team members will see the team and its issues. People who aren't on the team are unassigned from its issues and unsubscribed from them, and the team becomes invite-only."
                : "Everyone in the workspace except guests will see the team and its issues."}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirm(false)}>
              Cancel
            </Button>
            <Button variant={next ? "destructive" : "default"} disabled={busy} onClick={apply}>
              {next ? "Make private" : "Make public"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </SettingsSection>
  );
}
