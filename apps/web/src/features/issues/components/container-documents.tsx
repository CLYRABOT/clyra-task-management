/**
 * The Documents section of a project, initiative, team or issue (DOC15): its top-level documents,
 * newest edit first, and a `+` that creates one there and opens it. It lives in the issues feature
 * (with the document data hooks) so projects, initiatives and team home can use it without a cycle.
 */
import {
  type DocumentPlace,
  type DocumentTemplate,
  documentSlug,
  type SyncedDocument,
} from "@clyra/domain";
import { Button } from "@clyra/ui/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@clyra/ui/components/dropdown-menu";
import { Link, useNavigate } from "@tanstack/react-router";
import { FileText, Plus } from "lucide-react";
import { createDocument, useDocuments, useDocumentTemplates } from "../data/documents.ts";
import { relativeTime } from "../lib/format.ts";

/** Is this a top-level document of that container? Pages follow their root. */
export function inPlace(doc: SyncedDocument, place: DocumentPlace): boolean {
  if (doc.parentId !== null || doc.container !== place.container) return false;
  switch (place.container) {
    case "team":
      return doc.teamId === place.teamId;
    case "project":
      return doc.projectId === place.projectId;
    case "initiative":
      return doc.initiativeId === place.initiativeId;
    case "issue":
      return doc.issueId === place.issueId;
    default:
      return true;
  }
}

const lastTouched = (d: SyncedDocument) => d.lastEditedAt ?? d.updatedAt;

export function ContainerDocuments({
  workspaceId,
  workspaceKey,
  place,
  canCreate,
  hideWhenEmpty = false,
  teamIds = [],
  className,
}: {
  workspaceId: string;
  workspaceKey: string;
  place: DocumentPlace;
  canCreate: boolean;
  /** An issue shows the section only once it has documents (they're made from its menu). */
  hideWhenEmpty?: boolean;
  /** Whose team templates the `+` offers, beside the workspace's (DOC16). */
  teamIds?: string[];
  className?: string;
}) {
  const all = useDocuments(workspaceId);
  const templates = useDocumentTemplates(workspaceId, teamIds);
  const navigate = useNavigate();
  const docs = all
    .filter((d) => inPlace(d, place))
    .sort((a, b) => lastTouched(b).localeCompare(lastTouched(a)));
  if (hideWhenEmpty && docs.length === 0) return null;

  const create = (template: DocumentTemplate | null = null) => {
    const { id } = createDocument(workspaceId, { place, template });
    void navigate({
      to: "/$workspace/document/$slugId",
      params: { workspace: workspaceKey, slugId: documentSlug({ id, title: "" }) },
    });
  };

  return (
    <section aria-labelledby={`documents-${place.container}`} className={className}>
      <div className="mb-2 flex items-center gap-2">
        <h2 id={`documents-${place.container}`} className="text-[13px] font-semibold">
          Documents
        </h2>
        {canCreate && templates.length === 0 && (
          <Button
            variant="ghost"
            size="icon-sm"
            className="size-6 text-muted-foreground"
            aria-label="New document here"
            onClick={() => create()}
          >
            <Plus className="size-3.5" aria-hidden="true" />
          </Button>
        )}
        {canCreate && templates.length > 0 && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                size="icon-sm"
                className="size-6 text-muted-foreground"
                aria-label="New document here"
              >
                <Plus className="size-3.5" aria-hidden="true" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="w-56">
              <DropdownMenuItem onSelect={() => create()}>
                <FileText aria-hidden="true" /> Blank document
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuLabel className="text-[12px] font-normal text-muted-foreground">
                Use template
              </DropdownMenuLabel>
              {templates.map((t) => (
                <DropdownMenuItem key={t.id} onSelect={() => create(t)}>
                  <span className="flex w-4 justify-center" aria-hidden="true">
                    {t.icon ?? <FileText />}
                  </span>
                  <span className="truncate">{t.name}</span>
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>
      {docs.length ? (
        <ul aria-label="Documents" className="divide-y rounded-lg border">
          {docs.map((d) => (
            <li key={d.id}>
              <Link
                to="/$workspace/document/$slugId"
                params={{ workspace: workspaceKey, slugId: documentSlug(d) }}
                className="flex items-center gap-2.5 px-3 py-2 text-[13px] outline-none hover:bg-accent/50 focus-visible:bg-accent/50"
              >
                {d.icon ? (
                  <span className="w-4 text-center text-[14px] leading-none">{d.icon}</span>
                ) : (
                  <FileText className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                )}
                <span className="min-w-0 flex-1 truncate">{d.title || "Untitled"}</span>
                <span className="shrink-0 text-[12px] text-muted-foreground">
                  {relativeTime(lastTouched(d))}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <p className="rounded-lg border border-dashed px-3 py-4 text-center text-[13px] text-muted-foreground">
          No documents yet.
        </p>
      )}
    </section>
  );
}
