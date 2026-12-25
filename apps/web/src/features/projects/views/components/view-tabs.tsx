/** The saved views as tabs, and the "+ View" menu that adds one by layout or by grouping. */
import { Button } from "@clyra/ui/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@clyra/ui/components/dropdown-menu";
import { cn } from "@clyra/ui/lib/utils";
import { Group, Plus } from "lucide-react";
import { useRef, useState } from "react";
import { GROUPINGS, LAYOUTS, type ProjectsView } from "../model/views.ts";
import { addView, setActiveView, updateView } from "../store/views-store.ts";
import { LAYOUT_ICONS } from "./bits.tsx";

export function ViewTabs({
  workspaceId,
  views,
  activeId,
}: {
  workspaceId: string;
  views: ProjectsView[];
  activeId: string;
}) {
  const [renaming, setRenaming] = useState<string | null>(null);
  return (
    <div className="flex min-w-0 items-center gap-0.5">
      <div
        role="tablist"
        aria-label="Project views"
        className="flex min-w-0 items-center gap-0.5 overflow-x-auto [scrollbar-width:none]"
      >
        {views.map((v) => {
          const Icon = LAYOUT_ICONS[v.layout];
          const active = v.id === activeId;
          if (renaming === v.id)
            return (
              <RenameInput
                key={v.id}
                name={v.name}
                onDone={(name) => {
                  if (name) updateView(workspaceId, v.id, { name });
                  setRenaming(null);
                }}
              />
            );
          return (
            <button
              key={v.id}
              type="button"
              role="tab"
              aria-selected={active}
              title="Double-click to rename"
              onClick={() => setActiveView(workspaceId, v.id)}
              onDoubleClick={() => setRenaming(v.id)}
              className={cn(
                "flex h-7 shrink-0 items-center gap-1.5 rounded-md px-2 text-[13px] text-muted-foreground outline-none hover:bg-accent/60 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/40",
                active && "bg-accent text-foreground font-medium",
              )}
            >
              <Icon className="size-3.5" aria-hidden="true" />
              {v.name}
            </button>
          );
        })}
      </div>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            size="xs"
            className="h-7 shrink-0 gap-1 px-2 text-muted-foreground"
            aria-label="Add view"
          >
            <Plus className="size-3.5" aria-hidden="true" />
            <span className="hidden sm:inline">View</span>
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-64">
          <DropdownMenuLabel className="text-[11px] text-muted-foreground">
            Add a view
          </DropdownMenuLabel>
          {LAYOUTS.map((l) => {
            const Icon = LAYOUT_ICONS[l.id];
            return (
              <DropdownMenuItem
                key={l.id}
                className="items-start gap-2.5 py-1.5"
                onSelect={() => addView(workspaceId, l.id)}
              >
                <Icon className="mt-0.5 size-4 text-muted-foreground" aria-hidden="true" />
                <span className="flex flex-col">
                  <span>{l.label}</span>
                  <span className="text-[11px] text-muted-foreground">{l.hint}</span>
                </span>
              </DropdownMenuItem>
            );
          })}
          <DropdownMenuSeparator />
          <DropdownMenuSub>
            <DropdownMenuSubTrigger className="gap-2.5">
              <Group className="size-4 text-muted-foreground" aria-hidden="true" />
              Grouped table
            </DropdownMenuSubTrigger>
            <DropdownMenuSubContent className="w-44">
              {GROUPINGS.filter((g) => g.id !== "none").map((g) => (
                <DropdownMenuItem key={g.id} onSelect={() => addView(workspaceId, "table", g.id)}>
                  By {g.label.toLowerCase()}
                </DropdownMenuItem>
              ))}
            </DropdownMenuSubContent>
          </DropdownMenuSub>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

function RenameInput({ name, onDone }: { name: string; onDone: (name: string | null) => void }) {
  const [value, setValue] = useState(name);
  // Escape unmounts the input, which can fire a blur: finish once.
  const done = useRef(false);
  const finish = (next: string | null) => {
    if (done.current) return;
    done.current = true;
    onDone(next);
  };
  return (
    <input
      // biome-ignore lint/a11y/noAutofocus: the input replaces the tab the user double-clicked
      autoFocus
      aria-label="View name"
      value={value}
      maxLength={60}
      onChange={(e) => setValue(e.target.value)}
      onFocus={(e) => e.target.select()}
      onBlur={() => finish(value.trim() || null)}
      onKeyDown={(e) => {
        if (e.key === "Enter") finish(value.trim() || null);
        if (e.key === "Escape") finish(null);
      }}
      className="h-7 w-36 shrink-0 rounded-md border bg-background px-2 text-[13px] outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
    />
  );
}
