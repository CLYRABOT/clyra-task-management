/**
 * Pinned documents on the Recent tab: cards you can drag to reorder, or, before anything is
 * pinned, a card that explains pins with a picker to choose some.
 */
import type { SyncedDocument, SyncedUser } from "@clyra/domain";
import { Button } from "@clyra/ui/components/button";
import {
  Picker,
  PickerContent,
  PickerEmpty,
  PickerItem,
  PickerList,
  PickerSearch,
  PickerTrigger,
} from "@clyra/ui/composition/picker";
import { cn } from "@clyra/ui/lib/utils";
import { Link } from "@tanstack/react-router";
import { FileClock, FileText, Plus, X } from "lucide-react";
import type { DragEvent, ReactElement } from "react";
import { pinDocument, relativeTime, shortDate, unpinDocument } from "#/features/issues/index.ts";
import { documentPath } from "../model/link.ts";

type Drag = {
  onDragStart: (e: DragEvent) => void;
  onDragOver: (e: DragEvent) => void;
  onDrop: (e: DragEvent) => void;
};

const titleOf = (d: SyncedDocument) => d.title || "Untitled";
const editedAt = (d: SyncedDocument) => d.lastEditedAt ?? d.updatedAt;

function DocIcon({ doc, className }: { doc: SyncedDocument; className?: string }) {
  return doc.icon ? (
    <span aria-hidden="true" className={cn("text-[15px] leading-none", className)}>
      {doc.icon}
    </span>
  ) : (
    <FileText aria-hidden="true" className={cn("size-4 text-muted-foreground", className)} />
  );
}

function DocumentPreview({ doc, editor }: { doc: SyncedDocument; editor?: SyncedUser }) {
  return (
    <section aria-label={titleOf(doc)} className="text-[13px]">
      <p className="flex items-center gap-2 px-3 pt-3 pb-2.5 font-medium">
        <DocIcon doc={doc} />
        <span className="truncate">{titleOf(doc)}</span>
      </p>
      <p className="flex items-center gap-2 border-t px-3 py-2.5 text-muted-foreground">
        <FileClock className="size-4 shrink-0" aria-hidden="true" />
        <span className="truncate">
          Last edited {shortDate(editedAt(doc))}
          {editor && ` by ${editor.name}`}
        </span>
      </p>
    </section>
  );
}

/** A searchable list of documents; picking one pins or unpins it. */
export function ChooseDocuments({
  workspaceId,
  docs,
  pinnedIds,
  usersById,
  children,
}: {
  workspaceId: string;
  docs: SyncedDocument[];
  pinnedIds: ReadonlySet<string>;
  usersById: Map<string, SyncedUser>;
  children: ReactElement;
}) {
  const choices = docs
    .filter((d) => !d.deletedAt)
    .sort((a, b) => editedAt(b).localeCompare(editedAt(a)));
  const toggle = (id: string) =>
    // Rejections are toasted by the sync engine.
    void (pinnedIds.has(id) ? unpinDocument(workspaceId, id) : pinDocument(workspaceId, id)).catch(
      () => {},
    );
  return (
    <Picker multiple value={[...pinnedIds]}>
      <PickerTrigger asChild>{children}</PickerTrigger>
      <PickerContent label="Choose documents" align="center" className="w-64">
        <PickerSearch placeholder="Search documents…" />
        <PickerList>
          <PickerEmpty>No matching documents</PickerEmpty>
          {choices.map((d) => (
            <PickerItem
              key={d.id}
              value={d.id}
              icon={<DocIcon doc={d} />}
              textValue={titleOf(d)}
              onSelect={toggle}
              preview={
                <DocumentPreview
                  doc={d}
                  editor={usersById.get(d.lastEditedBy ?? d.creatorId ?? "")}
                />
              }
              previewClassName="w-auto min-w-56 max-w-80 p-0"
            >
              {titleOf(d)}
            </PickerItem>
          ))}
        </PickerList>
      </PickerContent>
    </Picker>
  );
}

export function PinnedDocuments({
  workspaceId,
  workspaceKey,
  docs,
  pinned,
  usersById,
  drag,
  onDismissHint,
}: {
  workspaceId: string;
  workspaceKey: string;
  docs: SyncedDocument[];
  /** Pinned documents, in pin order. */
  pinned: SyncedDocument[];
  usersById: Map<string, SyncedUser>;
  drag: (documentId: string) => Drag | undefined;
  /** Hides the explainer for good; absent once it's been dismissed. */
  onDismissHint?: () => void;
}) {
  const pinnedIds = new Set(pinned.map((d) => d.id));
  const chooser = (trigger: ReactElement) => (
    <ChooseDocuments
      workspaceId={workspaceId}
      docs={docs}
      pinnedIds={pinnedIds}
      usersById={usersById}
    >
      {trigger}
    </ChooseDocuments>
  );

  if (pinned.length === 0) {
    if (!onDismissHint) return null;
    return (
      <section
        aria-label="Pinned documents"
        className="relative mx-4 mt-3 flex flex-col items-center gap-1 rounded-xl border border-dashed px-6 py-14 text-center"
      >
        <Button
          variant="ghost"
          size="icon-sm"
          className="absolute top-3 right-3 size-7 text-muted-foreground"
          aria-label="Dismiss pinned documents"
          onClick={onDismissHint}
        >
          <X className="size-4" aria-hidden="true" />
        </Button>
        <FileText className="mb-2 size-4 text-muted-foreground" aria-hidden="true" />
        <h2 className="font-medium text-[14px]">Pinned documents</h2>
        <p className="text-[13px] text-muted-foreground">
          Keep the documents you go back to most at the top
        </p>
        {chooser(
          <Button variant="secondary" size="sm" className="mt-3 rounded-full">
            Choose documents
          </Button>,
        )}
      </section>
    );
  }

  return (
    <section aria-label="Pinned documents" className="px-4 pt-3 pb-2">
      <ul className="flex flex-wrap gap-3">
        {pinned.map((doc) => (
          <li key={doc.id} draggable {...drag(doc.id)}>
            <Link
              {...documentPath(workspaceKey, doc)}
              className="flex h-44 w-44 flex-col gap-1 rounded-lg border bg-card p-4 transition-colors hover:bg-accent/50 focus-visible:outline-2 focus-visible:outline-ring"
            >
              <DocIcon doc={doc} className="mb-2" />
              <span className="line-clamp-3 font-medium text-[13px]">{titleOf(doc)}</span>
              <span className="text-[11px] text-muted-foreground">
                Updated {relativeTime(editedAt(doc))}
              </span>
            </Link>
          </li>
        ))}
        <li>
          {chooser(
            <button
              type="button"
              aria-label="Choose documents"
              className="flex h-44 w-12 items-center justify-center rounded-lg border border-dashed text-muted-foreground transition-colors hover:bg-accent/50 hover:text-foreground"
            >
              <Plus className="size-4" aria-hidden="true" />
            </button>,
          )}
        </li>
      </ul>
    </section>
  );
}
