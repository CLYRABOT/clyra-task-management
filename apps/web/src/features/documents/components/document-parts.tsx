/** Pieces of a document's page (DOC9): breadcrumbs, icon, sub-pages, authors and templates. */
import type { SyncedDocument } from "@clyra/domain";
import { Button } from "@clyra/ui/components/button";
import { Link } from "@tanstack/react-router";
import { ChevronRight, FileText, Plus } from "lucide-react";
import type { RefObject } from "react";
import { authorColor, EmojiPicker, type useDocumentTemplates } from "#/features/issues/index.ts";
import { containerLabel } from "../model/access.ts";
import { documentPath } from "../model/link.ts";

type Template = ReturnType<typeof useDocumentTemplates>[number];

export function DocumentBreadcrumbs({
  workspaceKey,
  root,
  teamName,
  ancestors,
  title,
}: {
  workspaceKey: string;
  root: SyncedDocument;
  teamName: string | undefined;
  ancestors: SyncedDocument[];
  title: string;
}) {
  return (
    <nav aria-label="Breadcrumbs" className="flex min-w-0 items-center gap-1 text-[13px]">
      <Link
        to="/$workspace/documents"
        params={{ workspace: workspaceKey }}
        search={{ tab: root.container === "workspace" ? "workspace" : "mine" }}
        className="shrink-0 text-muted-foreground hover:text-foreground"
      >
        {containerLabel(root, teamName)}
      </Link>
      {ancestors.map((a) => (
        <span key={a.id} className="flex min-w-0 items-center gap-1">
          <ChevronRight className="size-3 shrink-0 text-muted-foreground" aria-hidden="true" />
          <Link
            {...documentPath(workspaceKey, a)}
            className="truncate text-muted-foreground hover:text-foreground"
          >
            {a.title || "Untitled"}
          </Link>
        </span>
      ))}
      <ChevronRight className="size-3 shrink-0 text-muted-foreground" aria-hidden="true" />
      <h1 className="truncate font-medium">{title || "Untitled"}</h1>
    </nav>
  );
}

/** A team that turned off link sharing (DOC12) makes this document's link stop working. */
export function LinkPausedNotice({ teamName }: { teamName: string | undefined }) {
  return (
    <p
      role="status"
      className="mb-4 rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[13px] text-amber-700 dark:text-amber-300"
    >
      {teamName} has turned off sharing documents by link. People outside the team can't open this
      document from its link until it's turned back on.
    </p>
  );
}

export function DocumentIcon({
  icon,
  canEdit,
  onPick,
}: {
  icon: string | null;
  canEdit: boolean;
  onPick: (emoji: string | null) => void;
}) {
  if (!canEdit)
    return (
      <div className="mb-2 flex size-10 items-center justify-center text-3xl" aria-hidden="true">
        {icon ?? <FileText className="size-7 text-muted-foreground" />}
      </div>
    );
  return (
    <EmojiPicker label="Document icon" onPick={(e) => onPick(e.emoji ?? null)}>
      <button
        type="button"
        aria-label={icon ? "Change icon" : "Add icon"}
        className="mb-2 flex size-10 items-center justify-center rounded-md text-3xl hover:bg-accent"
      >
        {icon ?? <FileText className="size-7 text-muted-foreground" aria-hidden="true" />}
      </button>
    </EmojiPicker>
  );
}

export function ChildPages({
  workspaceKey,
  pages,
}: {
  workspaceKey: string;
  pages: SyncedDocument[];
}) {
  if (pages.length === 0) return null;
  return (
    <ul aria-label="Pages" className="mt-4 space-y-0.5 border-l pl-3">
      {pages.map((c) => (
        <li key={c.id}>
          <Link
            {...documentPath(workspaceKey, c)}
            className="flex items-center gap-2 rounded px-1 py-0.5 text-[13px] hover:bg-accent"
          >
            <span className="flex size-4 items-center justify-center" aria-hidden="true">
              {c.icon ?? <FileText className="size-3.5 text-muted-foreground" />}
            </span>
            {c.title || "Untitled"}
          </Link>
        </li>
      ))}
    </ul>
  );
}

/** The title, saved on blur or Enter, and Add page while the tree can nest deeper. */
export function DocumentTitle({
  inputRef,
  value,
  onChange,
  onSave,
  canEdit,
  depth,
  onAddPage,
}: {
  inputRef: RefObject<HTMLTextAreaElement | null>;
  value: string;
  onChange: (value: string) => void;
  onSave: () => void;
  canEdit: boolean;
  depth: number;
  onAddPage: () => void;
}) {
  return (
    <div className="flex items-start gap-2">
      <textarea
        ref={inputRef}
        aria-label="Document title"
        rows={1}
        value={value}
        readOnly={!canEdit}
        placeholder="Untitled"
        onChange={(e) => onChange(e.target.value.replace(/\n/g, ""))}
        onBlur={onSave}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            e.currentTarget.blur();
          }
        }}
        className="field-sizing-content min-w-0 flex-1 resize-none bg-transparent text-3xl font-semibold outline-none placeholder:text-muted-foreground/50"
      />
      {canEdit && depth < 5 && (
        <Button variant="ghost" size="xs" className="mt-2 gap-1" onClick={onAddPage}>
          <Plus className="size-3.5" aria-hidden="true" />
          Add page
        </Button>
      )}
    </div>
  );
}

/** Who wrote the body (DOC19), each in the colour their text is marked with. */
export function AuthorLegend({
  show,
  authors,
  nameOf,
}: {
  /** The viewer's preference: author names are on. */
  show: boolean;
  authors: string[];
  nameOf: (id: string) => string;
}) {
  if (!show || authors.length === 0) return null;
  return (
    <ul
      aria-label="Authors"
      className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground"
    >
      {authors.map((id) => (
        <li key={id} className="flex items-center gap-1.5">
          <span
            aria-hidden="true"
            className="size-2.5 rounded-full"
            style={{ backgroundColor: authorColor(id) }}
          />
          {nameOf(id)}
        </li>
      ))}
    </ul>
  );
}

/** An empty body offers the viewer's templates (DOC16). */
export function TemplateSuggestions({
  canEdit,
  bodyEmpty,
  templates,
  onApply,
}: {
  canEdit: boolean;
  bodyEmpty: boolean;
  templates: Template[];
  onApply: (template: Template) => void;
}) {
  if (!canEdit || !bodyEmpty || templates.length === 0) return null;
  return (
    <div className="mt-4 flex flex-wrap items-center gap-1.5 text-[13px]">
      <span className="text-muted-foreground">Start from a template:</span>
      {templates.slice(0, 6).map((t) => (
        <Button
          key={t.id}
          variant="outline"
          size="xs"
          className="gap-1.5"
          onClick={() => onApply(t)}
        >
          {t.icon ? <span aria-hidden="true">{t.icon}</span> : <FileText aria-hidden="true" />}
          {t.name}
        </Button>
      ))}
    </div>
  );
}
