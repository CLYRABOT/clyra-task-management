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
import {
  pickableUsers,
  SelectPicker,
  type TeamPermissions,
  UserCard,
  useTeamMembers,
  useUsers,
} from "#/features/issues/index.ts";
import { SettingsSection } from "#/shared/components/settings-frame.tsx";
import { UserAvatar } from "#/shared/components/user-avatar.tsx";
import { useMe } from "#/shared/lib/use-me.ts";
import { useCurrentWorkspace } from "#/shared/lib/use-workspace.ts";
import { TeamSettingsFrame } from "../components/team-settings-frame.tsx";
import { addTeamMember, removeTeamMember, setTeamMemberRole } from "../data/team-members.ts";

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
      {(team, can) => <Members team={team} can={can} />}
    </TeamSettingsFrame>
  );
}

function Members({ team, can }: { team: SyncedTeam; can: TeamPermissions }) {
  const workspace = useCurrentWorkspace();
  const me = useMe();
  const users = useUsers(workspace.id);
  const rows = useTeamMembers(team.id);
  const [pick, setPick] = useState("");
  const [busy, setBusy] = useState(false);

  const memberIds = useMemo(() => new Set(rows.map((r) => r.principalId)), [rows]);
  const roleOf = (id: string) => rows.find((r) => r.principalId === id)?.role ?? "member";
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
      {can.members && (
        <SettingsSection
          title="Add a member"
          description={
            team.joinPolicy === "open"
              ? "Workspace members can also join this team themselves."
              : "People join this team only when someone adds them."
          }
        >
          <div className="flex items-center gap-2">
            <SelectPicker
              searchPlaceholder="Search people…"
              label="Workspace member to add"
              className="w-64"
              value={pick || null}
              onChange={setPick}
              disabled={candidates.length === 0}
              placeholder={
                candidates.length ? "Choose a member…" : "Everyone is already on the team"
              }
              emptyText="No matching people"
              options={candidates.map((u) => ({
                value: u.id,
                label: u.name,
                keywords: u.username ? [u.username] : undefined,
                icon: <UserAvatar id={u.id} name={u.name} image={u.image} className="size-4" />,
                preview: <UserCard user={u} />,
              }))}
            />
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
                {can.manage && u.role !== "guest" ? (
                  <Select
                    value={roleOf(u.id)}
                    onValueChange={(r) =>
                      void setTeamMemberRole(
                        workspace.id,
                        team.id,
                        u.id,
                        r as "owner" | "member",
                      ).catch((e) => toast.error(errorText(e)))
                    }
                  >
                    <SelectTrigger
                      size="sm"
                      aria-label={`Team role of ${u.name}`}
                      className="w-28 text-[12px]"
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="owner">Team owner</SelectItem>
                      <SelectItem value="member">Member</SelectItem>
                    </SelectContent>
                  </Select>
                ) : (
                  roleOf(u.id) === "owner" && (
                    <span className="rounded-md bg-primary/15 px-2 py-0.5 text-[12px] font-medium text-primary">
                      Team owner
                    </span>
                  )
                )}
                {(can.members || self) && (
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
