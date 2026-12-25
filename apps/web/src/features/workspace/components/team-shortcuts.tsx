/**
 * Team navigation keys (Batch 3 T18): G A / G B / G C open the current team's Active, Backlog and
 * Cycles pages, and O T opens a team picker. "Current" is the team in the URL, else your first
 * team in sidebar order. Mount once in the app shell.
 */
import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@clyra/ui/components/command";
import { RowPreview } from "@clyra/ui/composition/picker";
import { useNavigate, useParams } from "@tanstack/react-router";
import { useState } from "react";
import { TeamIcon, TeamPreview, useActiveTeams, useTeamByKey } from "#/features/issues/index.ts";
import { useShortcut } from "#/shared/lib/shortcuts.ts";
import { useMe } from "#/shared/lib/use-me.ts";
import { useCurrentWorkspace } from "#/shared/lib/use-workspace.ts";
import { useOrderedTeams } from "./team-ordering.ts";

export function TeamShortcuts() {
  const workspace = useCurrentWorkspace();
  const me = useMe();
  const navigate = useNavigate();
  const { teamKey } = useParams({ strict: false });
  const inUrl = useTeamByKey(workspace.id, teamKey ?? "");
  const { teams: mine } = useOrderedTeams(workspace.id, me.user.id);
  const all = useActiveTeams(workspace.id);
  const [open, setOpen] = useState(false);
  const current = inUrl ?? mine[0];

  const go = (view: "active" | "backlog") => {
    if (!current) return;
    void navigate({
      to: "/$workspace/team/$teamKey/$view",
      params: { workspace: workspace.urlKey, teamKey: current.key, view },
    });
  };
  useShortcut(
    { id: "go-active", keys: "g a", label: "Go to the team's active issues", group: "Navigation" },
    () => go("active"),
  );
  useShortcut(
    { id: "go-backlog", keys: "g b", label: "Go to the team's backlog", group: "Navigation" },
    () => go("backlog"),
  );
  useShortcut(
    { id: "go-cycles", keys: "g c", label: "Go to the team's cycles", group: "Navigation" },
    () => {
      if (!current) return;
      void navigate({
        to: "/$workspace/team/$teamKey/cycles",
        params: { workspace: workspace.urlKey, teamKey: current.key },
      });
    },
  );
  useShortcut(
    { id: "go-archive", keys: "g x", label: "Go to the team's archive", group: "Navigation" },
    () => {
      if (!current) return;
      void navigate({
        to: "/$workspace/team/$teamKey/archive",
        params: { workspace: workspace.urlKey, teamKey: current.key },
      });
    },
  );
  useShortcut({ id: "open-team", keys: "o t", label: "Open team", group: "Navigation" }, () =>
    setOpen(true),
  );

  // Your teams first, in your order; then the other teams you can see.
  const mineIds = new Set(mine.map((t) => t.id));
  const others = all.filter((t) => !mineIds.has(t.id));
  const open_ = (key: string) => {
    setOpen(false);
    void navigate({
      to: "/$workspace/team/$teamKey/$view",
      params: { workspace: workspace.urlKey, teamKey: key, view: "all" },
    });
  };
  return (
    <CommandDialog
      open={open}
      onOpenChange={setOpen}
      title="Open team"
      description="Search teams and open one."
      showCloseButton={false}
    >
      <CommandInput placeholder="Open team…" aria-label="Search teams" />
      <CommandList>
        <CommandEmpty>No matching teams</CommandEmpty>
        {[
          { heading: "Your teams", teams: mine },
          { heading: "Other teams", teams: others },
        ].map(
          (g) =>
            g.teams.length > 0 && (
              <CommandGroup key={g.heading} heading={g.heading}>
                {g.teams.map((t) => (
                  <RowPreview
                    key={t.id}
                    value={`${t.name} ${t.key} ${t.id}`}
                    preview={<TeamPreview team={t} />}
                    className="p-0"
                    onEscape={() => setOpen(false)}
                  >
                    <CommandItem
                      value={`${t.name} ${t.key} ${t.id}`}
                      onSelect={() => open_(t.key)}
                      className="gap-2 text-[13px]"
                    >
                      <TeamIcon team={t} />
                      <span className="truncate">{t.name}</span>
                      <span className="text-muted-foreground">{t.key}</span>
                    </CommandItem>
                  </RowPreview>
                ))}
              </CommandGroup>
            ),
        )}
      </CommandList>
    </CommandDialog>
  );
}
