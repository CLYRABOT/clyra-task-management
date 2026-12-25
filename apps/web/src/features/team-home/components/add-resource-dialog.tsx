/** Pin a link, one of the team's issues or one of its projects to the team's home page. */
import { issueIdentifier, type SyncedTeam } from "@clyra/domain";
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
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@clyra/ui/components/dialog";
import { Input } from "@clyra/ui/components/input";
import { Label } from "@clyra/ui/components/label";
import { toast } from "@clyra/ui/components/sonner";
import { ToggleGroup, ToggleGroupItem } from "@clyra/ui/components/toggle-group";
import { RowPreview } from "@clyra/ui/composition/picker";
import { type FormEvent, useMemo, useState } from "react";
import {
  IssuePreview,
  ProjectIcon,
  ProjectPreview,
  useIssues,
  useProjects,
} from "#/features/issues/index.ts";
import { topMatches } from "#/shared/lib/top-matches.ts";
import { useCurrentWorkspace } from "#/shared/lib/use-workspace.ts";
import { pinTeamResource } from "../data/resources.ts";

type Kind = "link" | "issue" | "project";
const errorText = (e: unknown) => (e instanceof Error ? e.message : "Something went wrong");

export function AddResourceDialog({
  team,
  pinnedIds,
  open,
  onOpenChange,
}: {
  team: SyncedTeam;
  /** Issues and projects already pinned, left out of the pickers. */
  pinnedIds: Set<string>;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const workspace = useCurrentWorkspace();
  const [kind, setKind] = useState<Kind>("link");
  const [url, setUrl] = useState("");
  const [title, setTitle] = useState("");
  const [busy, setBusy] = useState(false);
  const issues = useIssues({ workspaceId: workspace.id, teamId: team.id });
  const allProjects = useProjects(workspace.id);
  const projects = useMemo(
    () => allProjects.filter((p) => p.teamIds.includes(team.id) && !pinnedIds.has(p.id)),
    [allProjects, team.id, pinnedIds],
  );
  const [search, setSearch] = useState("");
  // Search first, then cap: slicing first would hide every issue past the cap from the search.
  const pickable = useMemo(
    () =>
      topMatches(
        issues.filter((i) => !pinnedIds.has(i.id)),
        (i) => `${issueIdentifier(team.key, i.number)} ${i.title}`,
        search,
        50,
      ),
    [issues, pinnedIds, search, team.key],
  );

  const close = (next: boolean) => {
    onOpenChange(next);
    if (!next) {
      setUrl("");
      setTitle("");
      setSearch("");
      setKind("link");
    }
  };
  const pin = (input: Parameters<typeof pinTeamResource>[2]) => {
    setBusy(true);
    pinTeamResource(workspace.id, team.id, input)
      .then(() => {
        toast.success("Pinned to the team");
        close(false);
      })
      .catch((e) => toast.error(errorText(e)))
      .finally(() => setBusy(false));
  };
  const submitLink = (e: FormEvent) => {
    e.preventDefault();
    if (url.trim()) pin({ kind: "link", url, title });
  };

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Pin a resource</DialogTitle>
        </DialogHeader>
        <ToggleGroup
          type="single"
          variant="outline"
          size="sm"
          value={kind}
          onValueChange={(v) => {
            if (!v) return;
            setKind(v as Kind);
            setSearch("");
          }}
          aria-label="Resource type"
        >
          <ToggleGroupItem value="link">Link</ToggleGroupItem>
          <ToggleGroupItem value="issue">Issue</ToggleGroupItem>
          <ToggleGroupItem value="project">Project</ToggleGroupItem>
        </ToggleGroup>
        {kind === "link" ? (
          <form onSubmit={submitLink} className="flex flex-col gap-3">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="resource-url">Link</Label>
              <Input
                id="resource-url"
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                placeholder="https://"
                autoFocus
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="resource-title">Label (optional)</Label>
              <Input
                id="resource-title"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                maxLength={120}
              />
            </div>
            <DialogFooter>
              <Button type="button" variant="ghost" onClick={() => close(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={busy || !url.trim()}>
                Pin link
              </Button>
            </DialogFooter>
          </form>
        ) : (
          <Command className="rounded-md border">
            <CommandInput
              value={search}
              onValueChange={setSearch}
              placeholder={kind === "issue" ? "Search the team's issues…" : "Search projects…"}
              aria-label={kind === "issue" ? "Search issues" : "Search projects"}
            />
            <CommandList className="max-h-64">
              <CommandEmpty>
                {kind === "issue" ? "No issues to pin." : "No projects to pin."}
              </CommandEmpty>
              {kind === "issue"
                ? pickable.shown.map((i) => {
                    const id = issueIdentifier(team.key, i.number);
                    const value = `${id} ${i.title}`.trim();
                    return (
                      <RowPreview
                        key={i.id}
                        value={value}
                        preview={<IssuePreview issue={i} />}
                        className="p-0"
                        onEscape={() => close(false)}
                      >
                        <CommandItem
                          value={value}
                          disabled={busy}
                          onSelect={() => pin({ kind: "issue", targetId: i.id })}
                        >
                          <span className="w-16 shrink-0 font-mono text-xs text-muted-foreground">
                            {id}
                          </span>
                          <span className="truncate">{i.title}</span>
                        </CommandItem>
                      </RowPreview>
                    );
                  })
                : projects.map((p) => (
                    <RowPreview
                      key={p.id}
                      value={p.name.trim()}
                      preview={<ProjectPreview project={p} />}
                      className="p-0"
                      onEscape={() => close(false)}
                    >
                      <CommandItem
                        value={p.name.trim()}
                        disabled={busy}
                        onSelect={() => pin({ kind: "project", targetId: p.id })}
                      >
                        <ProjectIcon project={p} />
                        <span className="truncate">{p.name}</span>
                      </CommandItem>
                    </RowPreview>
                  ))}
              {kind === "issue" && pickable.total > pickable.shown.length && (
                <p className="px-2 py-1.5 text-[12px] text-muted-foreground">
                  Showing {pickable.shown.length} of {pickable.total}. Type to narrow down.
                </p>
              )}
            </CommandList>
          </Command>
        )}
      </DialogContent>
    </Dialog>
  );
}
