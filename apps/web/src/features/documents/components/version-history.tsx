/**
 * Version history of a document (DOC18): saved versions grouped by day on the left, a read-only
 * preview on the right with the blocks that differ from the current body highlighted, and
 * Restore. Restoring puts the old body into the live editor, so it reaches collaborators like any
 * edit and Undo takes it back; the server keeps the body it replaces as a version first.
 */
import type { DocumentVersion, SyncedUser } from "@clyra/domain";
import type { JSONContent } from "@clyra/richtext";
import { Button } from "@clyra/ui/components/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@clyra/ui/components/dialog";
import { Label } from "@clyra/ui/components/label";
import { toast } from "@clyra/ui/components/sonner";
import { Switch } from "@clyra/ui/components/switch";
import { cn } from "@clyra/ui/lib/utils";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { Editor } from "@tiptap/react";
import { History } from "lucide-react";
import { useMemo, useState } from "react";
import {
  documentVersionQuery,
  documentVersionsQuery,
  LazyRichEditor,
  restoreDocumentVersion,
  useUsers,
} from "#/features/issues/index.ts";
import { UserAvatar } from "#/shared/components/user-avatar.tsx";
import { highlightChanges } from "../model/version-diff.ts";

const KIND_LABEL = { auto: null, restore: "Before restore", import: "Imported" } as const;

const dayLabel = (iso: string) => {
  const d = new Date(iso);
  const today = new Date();
  const yesterday = new Date(today.getTime() - 86_400_000);
  if (d.toDateString() === today.toDateString()) return "Today";
  if (d.toDateString() === yesterday.toDateString()) return "Yesterday";
  return d.toLocaleDateString(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
    ...(d.getFullYear() === today.getFullYear() ? {} : { year: "numeric" }),
  });
};
const timeLabel = (iso: string) =>
  new Date(iso).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });

export function VersionHistoryDialog({
  open,
  onOpenChange,
  workspaceId,
  documentId,
  editor,
  canEdit,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  workspaceId: string;
  documentId: string;
  editor: Editor | null;
  canEdit: boolean;
}) {
  const queryClient = useQueryClient();
  const users = useUsers(workspaceId);
  const { data: versions, isPending } = useQuery({
    ...documentVersionsQuery(workspaceId, documentId),
    enabled: open,
  });
  const [picked, setPicked] = useState<string | null>(null);
  const selected = picked ?? versions?.[0]?.id ?? null;
  const { data: version } = useQuery({
    ...documentVersionQuery(workspaceId, documentId, selected ?? ""),
    enabled: open && selected !== null,
  });
  const [compare, setCompare] = useState(true);
  const [restoring, setRestoring] = useState(false);

  // The current body is read when a version is shown; history isn't live-updated while open.
  const preview = useMemo(() => {
    if (!version) return null;
    const current = editor?.getJSON() as JSONContent | undefined;
    if (!compare || !current) return { doc: version.body, changed: 0, addedSince: 0 };
    return highlightChanges(version.body, current);
  }, [version, compare, editor]);

  const groups = useMemo(() => {
    const out: { day: string; items: NonNullable<typeof versions> }[] = [];
    for (const v of versions ?? []) {
      const day = dayLabel(v.createdAt);
      const last = out.at(-1);
      if (last?.day === day) last.items.push(v);
      else out.push({ day, items: [v] });
    }
    return out;
  }, [versions]);

  async function restore() {
    if (!selected || !editor) return;
    setRestoring(true);
    try {
      const body = await restoreDocumentVersion(workspaceId, documentId, selected);
      editor.commands.setContent(body);
      await queryClient.invalidateQueries({
        queryKey: documentVersionsQuery(workspaceId, documentId).queryKey,
      });
      toast.success("Version restored");
      onOpenChange(false);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Couldn't restore the version");
    } finally {
      setRestoring(false);
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        if (!o) setPicked(null);
        onOpenChange(o);
      }}
    >
      <DialogContent className="flex h-[85vh] max-w-5xl flex-col gap-0 p-0 sm:max-w-5xl">
        <DialogHeader className="border-b px-5 py-3">
          <DialogTitle>Version history</DialogTitle>
          <DialogDescription>
            A version is saved after a few minutes without edits, and every 30 minutes of continuous
            editing.
          </DialogDescription>
        </DialogHeader>
        <div className="flex min-h-0 flex-1">
          <div className="flex min-h-0 flex-1 flex-col">
            <div className="flex items-center gap-3 border-b px-5 py-2 text-sm">
              <div className="flex items-center gap-2">
                <Switch id="version-compare" checked={compare} onCheckedChange={setCompare} />
                <Label htmlFor="version-compare">Highlight changes</Label>
              </div>
              {compare && preview && <ChangeSummary preview={preview} />}
              {canEdit && (
                <Button
                  size="sm"
                  className="ml-auto"
                  disabled={!version || !editor || restoring}
                  onClick={() => void restore()}
                >
                  Restore this version
                </Button>
              )}
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto px-8 py-6">
              <VersionPreview
                previewKey={`${selected}-${compare}`}
                preview={preview}
                empty={!isPending && versions?.length === 0}
                workspaceId={workspaceId}
              />
            </div>
          </div>
          <VersionList groups={groups} selected={selected} users={users} onPick={setPicked} />
        </div>
      </DialogContent>
    </Dialog>
  );
}

type Preview = ReturnType<typeof highlightChanges>;

function ChangeSummary({ preview }: { preview: Preview }) {
  if (preview.changed === 0 && preview.addedSince === 0) return null;
  return (
    <span className="text-muted-foreground">
      {preview.changed} block{preview.changed === 1 ? "" : "s"} differ
      {preview.addedSince > 0 && ` · ${preview.addedSince} added since`}
    </span>
  );
}

function VersionPreview({
  previewKey,
  preview,
  empty,
  workspaceId,
}: {
  /** Remounts the read-only editor when the version or the highlighting changes. */
  previewKey: string;
  preview: Preview | null;
  empty: boolean;
  workspaceId: string;
}) {
  if (preview)
    return (
      <LazyRichEditor
        key={previewKey}
        content={preview.doc}
        canEdit={false}
        workspaceId={workspaceId}
        label="Version preview"
        className="text-[15px] leading-relaxed"
      />
    );
  if (!empty) return null;
  return (
    <div className="flex h-full flex-col items-center justify-center gap-2 text-center text-sm text-muted-foreground">
      <History className="size-8" aria-hidden="true" />
      No versions yet. One is saved a few minutes after the document is edited.
    </div>
  );
}

function VersionList({
  groups,
  selected,
  users,
  onPick,
}: {
  groups: { day: string; items: DocumentVersion[] }[];
  selected: string | null;
  users: SyncedUser[];
  onPick: (id: string) => void;
}) {
  const userOf = (id: string) => users.find((u) => u.id === id);
  return (
    <nav aria-label="Versions" className="w-64 shrink-0 overflow-y-auto border-l bg-subtle/40 p-2">
      {groups.map((g) => (
        <div key={g.day} className="mb-3">
          <div className="px-2 py-1 text-xs font-medium text-muted-foreground">{g.day}</div>
          {g.items.map((v) => {
            const kind = KIND_LABEL[v.kind];
            return (
              <button
                key={v.id}
                type="button"
                aria-current={v.id === selected ? "true" : undefined}
                onClick={() => onPick(v.id)}
                className={cn(
                  "flex w-full flex-col gap-1 rounded-md px-2 py-1.5 text-left text-sm hover:bg-accent",
                  v.id === selected && "bg-accent",
                )}
              >
                <span className="flex items-center gap-2">
                  {timeLabel(v.createdAt)}
                  {kind && <span className="text-xs text-muted-foreground">{kind}</span>}
                </span>
                {v.authorIds.length > 0 && (
                  <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
                    <span className="flex -space-x-1">
                      {v.authorIds.slice(0, 3).map((id) => {
                        const u = userOf(id);
                        return (
                          <UserAvatar
                            key={id}
                            id={id}
                            name={u?.name ?? "Someone"}
                            image={u?.image ?? null}
                            className="size-4 ring-1 ring-background"
                          />
                        );
                      })}
                    </span>
                    <span className="truncate">
                      {v.authorIds.map((id) => userOf(id)?.name ?? "Someone").join(", ")}
                    </span>
                  </span>
                )}
              </button>
            );
          })}
        </div>
      ))}
    </nav>
  );
}
