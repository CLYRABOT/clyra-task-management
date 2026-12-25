/**
 * Settings → "Join or create a team": public teams you aren't on yet, with a Join button each.
 * Invite-only teams are listed too, so people know they exist and whom to ask.
 */
import { canCreateTeam } from "@clyra/domain";
import { Button } from "@clyra/ui/components/button";
import { Input } from "@clyra/ui/components/input";
import { toast } from "@clyra/ui/components/sonner";
import { Link } from "@tanstack/react-router";
import { Search } from "lucide-react";
import { useState } from "react";
import {
  canSelfJoin,
  joinTeam,
  TeamIcon,
  useActiveTeams,
  useMyTeams,
  useTeamSizes,
} from "#/features/issues/index.ts";
import { SettingsFrame } from "#/shared/components/settings-frame.tsx";
import { ApiError } from "#/shared/lib/api.ts";
import { useMe } from "#/shared/lib/use-me.ts";
import { useCurrentWorkspace } from "#/shared/lib/use-workspace.ts";

export function JoinTeamPage() {
  const workspace = useCurrentWorkspace();
  const me = useMe();
  const teams = useActiveTeams(workspace.id);
  const mine = new Set(useMyTeams(workspace.id, me.user.id).map((t) => t.id));
  const sizes = useTeamSizes(workspace.id);
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const mayCreate = canCreateTeam(workspace.role, workspace.features);

  const q = query.trim().toLowerCase();
  const others = teams.filter(
    (t) =>
      !mine.has(t.id) &&
      !t.private &&
      (!q || t.name.toLowerCase().includes(q) || t.key.toLowerCase().includes(q)),
  );

  const join = (id: string, name: string) => {
    setBusy(id);
    joinTeam(workspace.id, id)
      .then(() => toast.success(`You joined ${name}`))
      .catch((e) => toast.error(e instanceof ApiError ? e.message : "Couldn't join the team"))
      .finally(() => setBusy(null));
  };

  return (
    <SettingsFrame
      title={mayCreate ? "Join or create a team" : "Join a team"}
      description={
        mayCreate
          ? "Teams you join show up in your sidebar."
          : "Teams you join show up in your sidebar. Only workspace admins can create teams."
      }
      actions={
        mayCreate && (
          <Button size="sm" asChild>
            <Link to="/$workspace/settings/new-team" params={{ workspace: workspace.urlKey }}>
              Create a team
            </Link>
          </Button>
        )
      }
    >
      <div className="relative mb-3">
        <Search
          className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
          aria-hidden="true"
        />
        <Input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search teams"
          aria-label="Search teams"
          className="h-8 pl-8 text-[13px]"
        />
      </div>
      {others.length === 0 ? (
        <p className="rounded-lg border px-4 py-8 text-center text-[13px] text-muted-foreground">
          {q ? `No teams match “${query.trim()}”.` : "You're on every team you can join."}
        </p>
      ) : (
        <ul aria-label="Teams you can join" className="divide-y rounded-lg border">
          {others.map((t) => {
            const size = sizes.get(t.id) ?? 0;
            const open = canSelfJoin(t, workspace.role);
            return (
              <li key={t.id} className="flex items-center gap-3 px-4 py-2.5">
                <TeamIcon team={t} className="size-6 text-[11px]" />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[13px] font-medium">{t.name}</p>
                  <p className="text-[12px] text-muted-foreground">
                    {t.key} · {size} {size === 1 ? "member" : "members"}
                    {!open && " · Invite only"}
                  </p>
                </div>
                {open ? (
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-7 text-[12px]"
                    disabled={busy === t.id}
                    aria-label={`Join ${t.name}`}
                    onClick={() => join(t.id, t.name)}
                  >
                    Join
                  </Button>
                ) : (
                  <span className="text-[12px] text-muted-foreground">Ask a team owner</span>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </SettingsFrame>
  );
}
