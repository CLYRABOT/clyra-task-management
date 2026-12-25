/**
 * The templates of the workspace or of one team (DOC16): a list with New, Edit, Duplicate and
 * Delete. Editing uses the rich editor on its own (no collab): a template is saved as a whole.
 */
import type { DocumentTemplate } from "@clyra/domain";
import { Button } from "@clyra/ui/components/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@clyra/ui/components/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@clyra/ui/components/dropdown-menu";
import { Input } from "@clyra/ui/components/input";
import { toast } from "@clyra/ui/components/sonner";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Ellipsis, FileText, Plus } from "lucide-react";
import { useRef, useState } from "react";
import {
  deleteDocumentTemplate,
  documentTemplatesQuery,
  EmojiPicker,
  LazyRichEditor,
  type RichEditorHandle,
  saveDocumentTemplate,
} from "#/features/issues/index.ts";

type Draft = { id?: string; name: string; icon: string | null; body: Record<string, unknown> };

const EMPTY_BODY = { type: "doc", content: [{ type: "paragraph" }] };

const message = (e: unknown) => (e instanceof Error ? e.message : "Something went wrong");

export function DocumentTemplateList({
  workspaceId,
  teamId,
  canEdit,
}: {
  workspaceId: string;
  /** null: the workspace's templates. */
  teamId: string | null;
  canEdit: boolean;
}) {
  const queryClient = useQueryClient();
  const query = useQuery(documentTemplatesQuery(workspaceId));
  const templates = (query.data ?? []).filter((t) => t.teamId === teamId);
  const [editing, setEditing] = useState<Draft | null>(null);
  const [deleting, setDeleting] = useState<DocumentTemplate | null>(null);
  const refresh = () =>
    queryClient.invalidateQueries({ queryKey: documentTemplatesQuery(workspaceId).queryKey });

  const save = async (draft: Draft) => {
    try {
      await saveDocumentTemplate(workspaceId, { ...draft, teamId });
      setEditing(null);
      toast(draft.id ? "Template saved" : "Template created");
    } catch (e) {
      toast.error(message(e));
    }
    await refresh();
  };
  const remove = async (t: DocumentTemplate) => {
    setDeleting(null);
    try {
      await deleteDocumentTemplate(workspaceId, t.id);
      toast("Template deleted");
    } catch (e) {
      toast.error(message(e));
    }
    await refresh();
  };

  return (
    <section aria-label="Document templates" className="flex flex-col gap-3">
      <div className="flex items-center gap-2">
        <p className="text-[13px] text-muted-foreground">
          {teamId
            ? "Templates for this team's documents."
            : "Templates anyone in the workspace can start a document from."}
        </p>
        {canEdit && (
          <Button
            size="sm"
            className="ml-auto"
            onClick={() => setEditing({ name: "", icon: null, body: EMPTY_BODY })}
          >
            <Plus aria-hidden="true" /> New template
          </Button>
        )}
      </div>
      {templates.length ? (
        <ul aria-label="Templates" className="divide-y rounded-lg border">
          {templates.map((t) => (
            <li key={t.id} className="flex items-center gap-2.5 px-3 py-2 text-[13px]">
              <span className="flex w-5 justify-center" aria-hidden="true">
                {t.icon ?? <FileText className="size-4 text-muted-foreground" />}
              </span>
              <span className="min-w-0 flex-1 truncate">{t.name}</span>
              {canEdit && (
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      className="size-7 text-muted-foreground"
                      aria-label={`Actions for ${t.name}`}
                    >
                      <Ellipsis className="size-4" aria-hidden="true" />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <DropdownMenuItem
                      onSelect={() =>
                        setEditing({ id: t.id, name: t.name, icon: t.icon, body: t.body })
                      }
                    >
                      Edit…
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      onSelect={() =>
                        void save({
                          name: `${t.name} (copy)`.slice(0, 80),
                          icon: t.icon,
                          body: t.body,
                        })
                      }
                    >
                      Duplicate
                    </DropdownMenuItem>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem variant="destructive" onSelect={() => setDeleting(t)}>
                      Delete
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="rounded-lg border border-dashed px-3 py-6 text-center text-[13px] text-muted-foreground">
          {query.isLoading ? "Loading…" : "No templates yet."}
        </p>
      )}

      {editing && (
        <TemplateDialog
          workspaceId={workspaceId}
          draft={editing}
          onSave={save}
          onClose={() => setEditing(null)}
        />
      )}
      <Dialog open={deleting !== null} onOpenChange={(open) => !open && setDeleting(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Delete “{deleting?.name}”?</DialogTitle>
            <DialogDescription>
              Documents made from it keep their text. Nobody can start from it any more.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeleting(null)}>
              Cancel
            </Button>
            <Button variant="destructive" onClick={() => deleting && void remove(deleting)}>
              Delete
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}

function TemplateDialog({
  workspaceId,
  draft,
  onSave,
  onClose,
}: {
  workspaceId: string;
  draft: Draft;
  onSave: (d: Draft) => Promise<void>;
  onClose: () => void;
}) {
  const [name, setName] = useState(draft.name);
  const [icon, setIcon] = useState(draft.icon);
  const [saving, setSaving] = useState(false);
  const editor = useRef<RichEditorHandle>(null);
  const submit = async () => {
    if (!name.trim()) return;
    setSaving(true);
    await onSave({
      id: draft.id,
      name: name.trim(),
      icon,
      body: (editor.current?.getJSON() as Record<string, unknown> | null) ?? draft.body,
    });
    setSaving(false);
  };
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{draft.id ? "Edit template" : "New template"}</DialogTitle>
          <DialogDescription>New documents made from it start with this text.</DialogDescription>
        </DialogHeader>
        <div className="flex items-center gap-2">
          <EmojiPicker label="Template icon" onPick={(e) => setIcon(e.emoji ?? null)}>
            <button
              type="button"
              aria-label={icon ? "Change icon" : "Add icon"}
              className="flex size-9 shrink-0 items-center justify-center rounded-md border text-lg hover:bg-accent"
            >
              {icon ?? <FileText className="size-4 text-muted-foreground" aria-hidden="true" />}
            </button>
          </EmojiPicker>
          <Input
            aria-label="Template name"
            placeholder="Template name"
            value={name}
            maxLength={80}
            onChange={(e) => setName(e.target.value)}
          />
        </div>
        <div className="max-h-[50vh] min-h-48 overflow-y-auto rounded-lg border px-4 py-3">
          <LazyRichEditor
            ref={editor}
            content={draft.body}
            canEdit
            workspaceId={workspaceId}
            label="Template body"
            placeholder="Write the template… Type / for blocks"
            className="min-h-40 text-[14px] leading-relaxed"
          />
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button disabled={!name.trim() || saving} onClick={() => void submit()}>
            {draft.id ? "Save" : "Create template"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
