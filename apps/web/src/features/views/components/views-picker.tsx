/** "Open view": O then V opens a searchable list of every view the viewer can see (V7). */
import type { SyncedView } from "@clyra/domain";
import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@clyra/ui/components/command";
import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { useTeams, useViews } from "#/features/issues/index.ts";
import { useShortcut } from "#/shared/lib/shortcuts.ts";
import { useCurrentWorkspace } from "#/shared/lib/use-workspace.ts";
import { scopeLabel } from "../model/sections.ts";
import { ViewIcon } from "./view-icon.tsx";

const GROUPS = [
  { kind: "issue", heading: "Issue views" },
  { kind: "project", heading: "Project views" },
  { kind: "initiative", heading: "Initiative views" },
] as const;

/** Mount once in the app shell. */
export function ViewsPicker() {
  const workspace = useCurrentWorkspace();
  const views = useViews(workspace.id);
  const teams = useTeams(workspace.id);
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);

  useShortcut({ id: "open-view", keys: "o v", label: "Open view", group: "Navigation" }, () =>
    setOpen(true),
  );

  const go = (v: SyncedView) => {
    setOpen(false);
    const team = v.contextual ? teams.find((t) => t.id === v.teamId) : undefined;
    void (team
      ? navigate({
          to: "/$workspace/team/$teamKey/view/$viewId",
          params: { workspace: workspace.urlKey, teamKey: team.key, viewId: v.id },
        })
      : navigate({
          to: "/$workspace/view/$viewId",
          params: { workspace: workspace.urlKey, viewId: v.id },
        }));
  };

  return (
    <CommandDialog
      open={open}
      onOpenChange={setOpen}
      title="Open view"
      description="Search saved views and open one."
      showCloseButton={false}
    >
      <CommandInput placeholder="Open view…" aria-label="Search views" />
      <CommandList>
        <CommandEmpty>{views.length ? "No matching views" : "No saved views yet."}</CommandEmpty>
        {GROUPS.map((g) => {
          const list = views.filter((v) => v.kind === g.kind);
          if (!list.length) return null;
          return (
            <CommandGroup key={g.kind} heading={g.heading}>
              {list.map((v) => (
                <CommandItem
                  key={v.id}
                  value={`${v.name} ${scopeLabel(v, teams)} ${v.id}`}
                  onSelect={() => go(v)}
                  className="gap-2 text-[13px]"
                >
                  <ViewIcon view={v} className="size-3.5" />
                  <span className="truncate">{v.name}</span>
                  <span className="truncate text-muted-foreground">{scopeLabel(v, teams)}</span>
                </CommandItem>
              ))}
            </CommandGroup>
          );
        })}
      </CommandList>
    </CommandDialog>
  );
}
