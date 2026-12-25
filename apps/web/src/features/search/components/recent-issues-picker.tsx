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
import { RowPreview } from "@clyra/ui/composition/picker";
import { useNavigate } from "@tanstack/react-router";
import { Store, useStore } from "@tanstack/react-store";
import { Clock } from "lucide-react";
import { type ReactElement, useMemo } from "react";
import {
  type IndexedIssue,
  IssuePreview,
  useIssue,
  useSearchIndex,
} from "#/features/issues/index.ts";
import { useRecent } from "#/shared/lib/recent.ts";
import { useShortcut } from "#/shared/lib/shortcuts.ts";
import { useMe } from "#/shared/lib/use-me.ts";
import { useCurrentWorkspace } from "#/shared/lib/use-workspace.ts";

const pickerStore = new Store({ open: false });
const setOpen = (open: boolean) => pickerStore.setState(() => ({ open }));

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

  useShortcut(
    { id: "open-recent-issue", keys: "o i", label: "Open recent issue", group: "Navigation" },
    () => setOpen(true),
  );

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
            <RecentRow key={i.id} issue={i}>
              <CommandItem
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
            </RecentRow>
          ))}
        </CommandGroup>
      </CommandList>
    </CommandDialog>
  );
}

/** A row with the issue's hover card (once the issue is in the replica). */
function RecentRow({ issue, children }: { issue: IndexedIssue; children: ReactElement }) {
  const synced = useIssue(issue.id);
  if (!synced) return children;
  return (
    <RowPreview
      value={`${issue.identifier} ${issue.title}`.trim()}
      preview={<IssuePreview issue={synced} />}
      className="p-0"
      onEscape={() => setOpen(false)}
    >
      {children}
    </RowPreview>
  );
}
