import type { SyncedTeam } from "@clyra/domain";
import { Button } from "@clyra/ui/components/button";
import {
  Command,
  CommandEmpty,
  CommandInput,
  CommandItem,
  CommandList,
} from "@clyra/ui/components/command";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@clyra/ui/components/dialog";
import { Label } from "@clyra/ui/components/label";
import { Popover, PopoverContent, PopoverTrigger } from "@clyra/ui/components/popover";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@clyra/ui/components/select";
import { toast } from "@clyra/ui/components/sonner";
import { Textarea } from "@clyra/ui/components/textarea";
import { useQueryClient } from "@tanstack/react-query";
import { Check, ChevronDown } from "lucide-react";
import { useId, useState } from "react";
import { z } from "zod";
import { TeamIcon } from "#/features/issues/index.ts";
import { ApiError } from "#/shared/lib/api.ts";
import { initials } from "#/shared/lib/queries.ts";
import { useCurrentWorkspace } from "#/shared/lib/use-workspace.ts";
import { invitationsQuery, inviteMembers, type MemberRole } from "../data/members.ts";

const email = z.email();
type InviteRole = Exclude<MemberRole, "owner">;
const ROLES: { value: InviteRole; label: string; hint: string }[] = [
  { value: "member", label: "Member", hint: "Joins public teams and works in them." },
  { value: "admin", label: "Admin", hint: "Also manages members, teams and settings." },
  { value: "guest", label: "Guest", hint: "Sees only the teams picked below." },
];

/** Splits "a@x.com, b@y.com\nc@z.com" into addresses, and reports the ones that aren't valid. */
export function parseEmails(text: string): { valid: string[]; invalid: string[] } {
  const parts = [...new Set(text.split(/[\s,;]+/).map((p) => p.trim().toLowerCase()))].filter(
    Boolean,
  );
  return {
    valid: parts.filter((p) => email.safeParse(p).success),
    invalid: parts.filter((p) => !email.safeParse(p).success),
  };
}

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
    <Popover>
      <PopoverTrigger asChild>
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
      </PopoverTrigger>
      <PopoverContent align="start" className="w-64 p-0">
        <Command>
          <CommandInput placeholder="Search teams…" />
          <CommandList>
            <CommandEmpty>No teams found.</CommandEmpty>
            {teams.map((t) => {
              const on = value.includes(t.id);
              return (
                <CommandItem
                  key={t.id}
                  value={`${t.name} ${t.key}`}
                  onSelect={() => onChange(on ? value.filter((v) => v !== t.id) : [...value, t.id])}
                >
                  <span className="flex w-4 justify-center">
                    {on && <Check className="size-3.5" aria-hidden="true" />}
                  </span>
                  <TeamIcon team={t} />
                  <span className="truncate font-medium">{t.name}</span>
                  <span className="ml-auto text-[12px] text-muted-foreground">{t.key}</span>
                </CommandItem>
              );
            })}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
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
  const [text, setText] = useState("");
  const [role, setRole] = useState<InviteRole>("member");
  const [teamIds, setTeamIds] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const emailsId = useId();
  const roleId = useId();
  const teamsId = useId();

  const reset = () => {
    setText("");
    setRole("member");
    setTeamIds([]);
    setError(null);
  };
  const close = (next: boolean) => {
    if (!next) reset();
    onOpenChange(next);
  };

  const submit = async () => {
    const { valid, invalid } = parseEmails(text);
    if (invalid.length) return setError(`Not an email: ${invalid.join(", ")}`);
    if (!valid.length) return setError("Enter at least one email");
    setBusy(true);
    try {
      const res = await inviteMembers(
        workspace.id,
        valid.map((e) => ({ email: e, role })),
        teamIds,
      );
      await queryClient.invalidateQueries(invitationsQuery(workspace.id));
      if (res.invited.length)
        toast.success(
          res.invited.length === 1
            ? `Invitation sent to ${res.invited[0]}`
            : `${res.invited.length} invitations sent`,
        );
      if (res.skipped.length) toast.info(`Already members: ${res.skipped.join(", ")}`);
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
            Send invitations by email, with a role and optional teams.
          </DialogDescription>
        </DialogHeader>
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <div className="flex flex-col gap-2">
            <Label htmlFor={emailsId}>Email</Label>
            <Textarea
              id={emailsId}
              aria-label="Emails to invite"
              placeholder="email@example.com, email2@example.com…"
              value={text}
              rows={3}
              aria-invalid={!!error}
              aria-describedby={error ? `${emailsId}-error` : undefined}
              onChange={(e) => {
                setText(e.target.value);
                setError(null);
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) void submit();
              }}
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
              Send invites
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
