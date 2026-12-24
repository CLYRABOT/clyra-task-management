/** Recent issues (S6): O then I, or the clock button in the header, opens a quick picker. */
import { Button } from "@clyra/ui/components/button";
import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@clyra/ui/components/command";
import { useNavigate } from "@tanstack/react-router";
import { Store, useStore } from "@tanstack/react-store";
import { Clock } from "lucide-react";
import { useEffect, useMemo } from "react";
import { type IndexedIssue, useSearchIndex } from "#/features/issues/index.ts";
import { useRecent } from "#/shared/lib/recent.ts";
import { useMe } from "#/shared/lib/use-me.ts";
import { useCurrentWorkspace } from "#/shared/lib/use-workspace.ts";

const pickerStore = new Store({ open: false });
const setOpen = (open: boolean) => pickerStore.setState(() => ({ open }));

/** How long after O the I still counts as the second key. */
const SEQUENCE_MS = 1000;

/** Clock button for the page header. */
export function RecentIssuesButton() {
  return (
    <Button
      variant="ghost"
      size="icon-sm"
      className="size-7 text-muted-foreground"
      aria-label="Recent issues"
      title="Recent issues (O then I)"
      onClick={() => setOpen(true)}
    >
      <Clock className="size-4" aria-hidden="true" />
    </Button>
  );
}

/** Mount once in the app shell. */
export function RecentIssuesPicker() {
  const workspace = useCurrentWorkspace();
  const me = useMe();
  const open = useStore(pickerStore, (s) => s.open);
  const ids = useRecent("issues", me.user.id, workspace.id);
  const index = useSearchIndex(workspace.id);
  const navigate = useNavigate();
  const recent = useMemo(() => {
    const byId = new Map(index.map((i) => [i.id, i]));
    return ids.map((id) => byId.get(id)).filter((i): i is IndexedIssue => Boolean(i));
  }, [ids, index]);

  useEffect(() => {
    let pressedO = 0;
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || e.defaultPrevented) return;
      const t = e.target as HTMLElement | null;
      if (t?.closest("input, textarea, select, [contenteditable=true], [role=dialog]")) return;
      const key = e.key.toLowerCase();
      if (key === "o") {
        pressedO = Date.now();
        return;
      }
      if (key === "i" && Date.now() - pressedO < SEQUENCE_MS) {
        pressedO = 0;
        e.preventDefault();
        setOpen(true);
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  return (
    <CommandDialog
      open={open}
      onOpenChange={setOpen}
      title="Recent issues"
      description="Issues you opened recently."
      showCloseButton={false}
    >
      <CommandInput placeholder="Open recent issue…" aria-label="Search recent issues" />
      <CommandList>
        <CommandEmpty>{recent.length ? "No match" : "Issues you open show up here."}</CommandEmpty>
        <CommandGroup heading="Recent issues">
          {recent.map((i) => (
            <CommandItem
              key={i.id}
              value={`${i.identifier} ${i.title}`}
              className="gap-2 text-[13px]"
              onSelect={() => {
                setOpen(false);
                void navigate({
                  to: "/$workspace/issue/$identifier",
                  params: { workspace: workspace.urlKey, identifier: i.identifier },
                });
              }}
            >
              <span className="w-16 shrink-0 font-mono text-[12px] text-muted-foreground">
                {i.identifier}
              </span>
              <span className="truncate">{i.title}</span>
            </CommandItem>
          ))}
        </CommandGroup>
      </CommandList>
    </CommandDialog>
  );
}
