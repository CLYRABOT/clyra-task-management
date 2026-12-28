import type { SyncedTeam } from "@clyra/domain";
import { Button } from "@clyra/ui/components/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@clyra/ui/components/dialog";
import { Label } from "@clyra/ui/components/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@clyra/ui/components/select";
import { toast } from "@clyra/ui/components/sonner";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronDown } from "lucide-react";
import { useId, useState } from "react";
import { type InviteLink, InviteLinks } from "#/features/invitations/index.ts";
import { OptionPicker, TeamIcon, TeamPreview } from "#/features/issues/index.ts";
import { ApiError } from "#/shared/lib/api.ts";
import { configQuery, initials } from "#/shared/lib/queries.ts";
import { useCurrentWorkspace } from "#/shared/lib/use-workspace.ts";
import { invitationsQuery, inviteMembers, type MemberRole } from "../data/members.ts";
import { addInvitees, type Invitee, InviteePicker, parseEmails } from "./invitee-picker.tsx";

type InviteRole = Exclude<MemberRole, "owner">;
const ROLES: { value: InviteRole; label: string; hint: string }[] = [
  { value: "member", label: "Member", hint: "Joins public teams and works in them." },
  { value: "admin", label: "Admin", hint: "Also manages members, teams and settings." },
  { value: "guest", label: "Guest", hint: "Sees only the teams picked below." },
];

function TeamsPicker({
  teams,
  value,
  onChange,
  id,
}: {
  teams: SyncedTeam[];
  value: string[];
  onChange: (ids: string[]) => void;
  id: string;
}) {
  const chosen = teams.filter((t) => value.includes(t.id));
  return (
    <OptionPicker
      label="Add to teams"
      placeholder="Search teams…"
      emptyText="No teams found."
      multiple
      selected={value}
      onSelect={(t) => onChange(value.includes(t) ? value.filter((v) => v !== t) : [...value, t])}
      options={teams.map((t) => ({
        value: t.id,
        label: t.name,
        keywords: [t.key],
        suffix: t.key,
        icon: <TeamIcon team={t} />,
        preview: <TeamPreview team={t} />,
      }))}
    >
      <Button
        id={id}
        variant="outline"
        className="w-full justify-between font-normal text-[13px]"
        aria-label="Add to teams"
      >
        <span className={chosen.length ? "truncate" : "truncate text-muted-foreground"}>
          {chosen.length ? chosen.map((t) => t.name).join(", ") : "Select teams…"}
        </span>
        <ChevronDown className="text-muted-foreground" aria-hidden="true" />
      </Button>
    </OptionPicker>
  );
}

/** "Invite to your workspace": emails, a role, and optionally teams the invitees join. */
export function InviteDialog({
  open,
  onOpenChange,
  teams,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  teams: SyncedTeam[];
}) {
  const workspace = useCurrentWorkspace();
  const queryClient = useQueryClient();
  const [invitees, setInvitees] = useState<Invitee[]>([]);
  const [text, setText] = useState("");
  const [role, setRole] = useState<InviteRole>("member");
  const [teamIds, setTeamIds] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [links, setLinks] = useState<InviteLink[]>([]);
  const inviteEmails = useQuery(configQuery).data?.inviteEmails ?? true;
  // Without email, people without an account get their invitation as a link.
  const needsLinks =
    !inviteEmails && (text.includes("@", 1) || invitees.some((i) => i.kind === "email"));
  const emailsId = useId();
  const roleId = useId();
  const teamsId = useId();

  const reset = () => {
    setInvitees([]);
    setText("");
    setRole("member");
    setTeamIds([]);
    setError(null);
    setLinks([]);
  };
  const close = (next: boolean) => {
    if (!next) reset();
    onOpenChange(next);
  };

  const submit = async () => {
    const { valid, invalid } = parseEmails(text);
    if (invalid.length)
      return setError(`Pick someone from the list, or enter a full email: ${invalid.join(", ")}`);
    const all = addInvitees(
      invitees,
      valid.map((email) => ({ kind: "email", email })),
    );
    if (!all.length) return setError("Add at least one person");
    setBusy(true);
    try {
      const res = await inviteMembers(
        workspace.id,
        all.map((i) => (i.kind === "email" ? { email: i.email } : { username: i.person.username })),
        role,
        teamIds,
      );
      await queryClient.invalidateQueries(invitationsQuery(workspace.id));
      if (res.skipped.length) toast.info(`Already members: ${res.skipped.join(", ")}`);
      if (res.links.length) return setLinks(res.links);
      if (res.invited.length)
        toast.success(
          res.invited.length === 1
            ? `Invitation sent to ${res.invited[0]}`
            : `${res.invited.length} invitations sent`,
        );
      close(false);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Couldn't send the invitations");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            {workspace.logoUrl ? (
              <img src={workspace.logoUrl} alt="" className="size-5 rounded object-cover" />
            ) : (
              <span className="flex size-5 items-center justify-center rounded bg-primary text-[10px] font-semibold text-primary-foreground">
                {initials(workspace.name).slice(0, 2)}
              </span>
            )}
            Invite to your workspace
          </DialogTitle>
          <DialogDescription className="sr-only">
            {inviteEmails
              ? "Invite people by username or email, with a role and optional teams."
              : "Invite people by username, or create links for email addresses."}
          </DialogDescription>
        </DialogHeader>
        {links.length > 0 ? (
          <>
            <InviteLinks links={links} />
            <DialogFooter>
              <Button className="rounded-full" onClick={() => close(false)}>
                Done
              </Button>
            </DialogFooter>
          </>
        ) : (
          <form
            className="flex min-w-0 flex-col gap-4"
            onSubmit={(e) => {
              e.preventDefault();
              void submit();
            }}
          >
            <div className="flex flex-col gap-2">
              <Label htmlFor={emailsId}>People</Label>
              <InviteePicker
                id={emailsId}
                workspaceId={workspace.id}
                value={invitees}
                onChange={(next) => {
                  setInvitees(next);
                  setError(null);
                }}
                text={text}
                onTextChange={(next) => {
                  setText(next);
                  setError(null);
                }}
                onSubmit={() => void submit()}
                errorId={error ? `${emailsId}-error` : undefined}
              />
              {error && (
                <p id={`${emailsId}-error`} className="text-[12px] text-destructive">
                  {error}
                </p>
              )}
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor={roleId}>Role</Label>
              <Select value={role} onValueChange={(v) => setRole(v as InviteRole)}>
                <SelectTrigger id={roleId} aria-label="Role" className="w-full text-[13px]">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {ROLES.map((r) => (
                    <SelectItem key={r.value} value={r.value}>
                      <span className="font-medium">{r.label}</span>
                      <span className="text-muted-foreground">{r.hint}</span>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            {teams.length > 0 && (
              <div className="flex flex-col gap-2">
                <Label htmlFor={teamsId}>
                  Add to team <span className="font-normal text-muted-foreground">(optional)</span>
                </Label>
                <TeamsPicker id={teamsId} teams={teams} value={teamIds} onChange={setTeamIds} />
              </div>
            )}
            <DialogFooter>
              <Button type="submit" disabled={busy} className="rounded-full">
                {needsLinks ? "Create invitation links" : "Send invites"}
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
