/** A team's members: who is on it, adding workspace members, and removing or leaving. */
import type { SyncedTeam } from "@clyra/domain";
import { Button } from "@clyra/ui/components/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@clyra/ui/components/select";
import { toast } from "@clyra/ui/components/sonner";
import { useMemo, useState } from "react";
import { pickableUsers, useTeamMembers, useUsers } from "#/features/issues/index.ts";
import { SettingsSection } from "#/shared/components/settings-frame.tsx";
import { UserAvatar } from "#/shared/components/user-avatar.tsx";
import { useMe } from "#/shared/lib/use-me.ts";
import { useCurrentWorkspace } from "#/shared/lib/use-workspace.ts";
import { TeamSettingsFrame } from "../components/team-settings-frame.tsx";
import { addTeamMember, removeTeamMember } from "../data/team-members.ts";

const errorText = (e: unknown) => (e instanceof Error ? e.message : "Something went wrong");
const ROLE: Record<string, string> = {
  owner: "Owner",
  admin: "Admin",
  member: "Member",
  guest: "Guest",
};

export function TeamMembersPage({ teamKey }: { teamKey: string }) {
  return (
    <TeamSettingsFrame teamKey={teamKey}>
      {(team, canManage) => <Members team={team} canManage={canManage} />}
    </TeamSettingsFrame>
  );
}

function Members({ team, canManage }: { team: SyncedTeam; canManage: boolean }) {
  const workspace = useCurrentWorkspace();
  const me = useMe();
  const users = useUsers(workspace.id);
  const rows = useTeamMembers(team.id);
  const [pick, setPick] = useState("");
  const [busy, setBusy] = useState(false);

  const memberIds = useMemo(() => new Set(rows.map((r) => r.principalId)), [rows]);
  const members = users
    .filter((u) => memberIds.has(u.id))
    .sort((a, b) => a.name.localeCompare(b.name));
  const candidates = pickableUsers(users)
    .filter((u) => !memberIds.has(u.id))
    .sort((a, b) => a.name.localeCompare(b.name));

  const add = () => {
    if (!pick) return;
    setBusy(true);
    addTeamMember(workspace.id, team.id, pick)
      .then(() => setPick(""))
      .catch((e) => toast.error(errorText(e)))
      .finally(() => setBusy(false));
  };
  const remove = (principalId: string) =>
    removeTeamMember(workspace.id, team.id, principalId).catch((e) => toast.error(errorText(e)));

  return (
    <>
      {canManage && (
        <SettingsSection title="Add a member" description="Anyone in the workspace can join.">
          <div className="flex items-center gap-2">
            <Select value={pick} onValueChange={setPick} disabled={candidates.length === 0}>
              <SelectTrigger aria-label="Workspace member to add" className="w-64 text-[13px]">
                <SelectValue
                  placeholder={
                    candidates.length ? "Choose a member…" : "Everyone is already on the team"
                  }
                />
              </SelectTrigger>
              <SelectContent>
                {candidates.map((u) => (
                  <SelectItem key={u.id} value={u.id}>
                    <UserAvatar id={u.id} name={u.name} image={u.image} />
                    {u.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Button size="sm" disabled={!pick || busy} onClick={add}>
              Add to team
            </Button>
          </div>
        </SettingsSection>
      )}
      <SettingsSection title={`Members (${members.length})`}>
        <ul aria-label="Team members" className="divide-y rounded-lg border">
          {members.map((u) => {
            const self = u.id === me.user.id;
            return (
              <li key={u.id} className="flex items-center gap-3 px-4 py-2.5 text-[13px]">
                <UserAvatar id={u.id} name={u.name} image={u.image} className="size-6" />
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium">
                    {u.name}
                    {self && <span className="font-normal text-muted-foreground"> (you)</span>}
                  </p>
                  {u.username && (
                    <p className="truncate text-[12px] text-muted-foreground">@{u.username}</p>
                  )}
                </div>
                <span className="text-[12px] text-muted-foreground">
                  {u.status === "suspended" ? "Suspended" : ROLE[u.role]}
                </span>
                {(canManage || self) && (
                  <Button
                    size="xs"
                    variant="ghost"
                    aria-label={self ? "Leave team" : `Remove ${u.name}`}
                    onClick={() => void remove(u.id)}
                  >
                    {self ? "Leave" : "Remove"}
                  </Button>
                )}
              </li>
            );
          })}
          {members.length === 0 && (
            <li className="px-4 py-6 text-center text-[13px] text-muted-foreground">
              Nobody is on this team yet.
            </li>
          )}
        </ul>
      </SettingsSection>
    </>
  );
}
