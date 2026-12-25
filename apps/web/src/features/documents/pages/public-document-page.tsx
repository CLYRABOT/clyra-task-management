/**
 * A published document as anyone with the link sees it (DOC21): title, body and its pages, read
 * only, with no comments, people or workspace data. Rendered at the document's own URL for
 * visitors who aren't members of the workspace, and for members who can't open it otherwise.
 */
import { documentSlugId, type PublicDocument } from "@clyra/domain";
import { Button } from "@clyra/ui/components/button";
import { LogoMark } from "@clyra/ui/components/logo";
import { useQuery } from "@tanstack/react-query";
import { Link, useLocation } from "@tanstack/react-router";
import { ChevronRight, FileText } from "lucide-react";
import { type ReactNode, useEffect } from "react";
import { LazyReadOnlyRichText, shortDate } from "#/features/issues/index.ts";
import { ApiError, api } from "#/shared/lib/api.ts";
import { documentPath } from "../model/link.ts";

const publicDocumentQuery = (workspaceKey: string, slugId: string) => ({
  queryKey: ["public-document", workspaceKey, slugId],
  queryFn: async () =>
    (
      await api<{ document: PublicDocument }>(
        `/api/public/${encodeURIComponent(workspaceKey)}/documents/${encodeURIComponent(documentSlugId(slugId))}`,
      )
    ).document,
  retry: (n: number, e: unknown) => !(e instanceof ApiError && e.status === 404) && n < 2,
  staleTime: 30_000,
});

function Icon({ icon, className }: { icon: string | null; className?: string }) {
  return icon ? (
    <span aria-hidden="true">{icon}</span>
  ) : (
    <FileText className={className ?? "size-4 text-muted-foreground"} aria-hidden="true" />
  );
}

/**
 * The public view. `chrome` adds a top bar with sign-in for visitors; members inside the app shell
 * get the page alone. `fallback` is shown when the document isn't public either.
 */
export function PublicDocumentView({
  workspaceKey,
  slugId,
  chrome,
  fallback,
}: {
  workspaceKey: string;
  slugId: string;
  chrome: boolean;
  fallback?: ReactNode;
}) {
  const location = useLocation();
  const { data: doc, isPending, isError } = useQuery(publicDocumentQuery(workspaceKey, slugId));

  useEffect(() => {
    if (doc) document.title = `${doc.title || "Untitled"} · Clyra`;
  }, [doc]);

  const shell = (children: ReactNode) =>
    chrome ? (
      <div className="flex min-h-dvh flex-col bg-background">
        <header className="flex items-center justify-between border-b px-5 py-2.5">
          <span className="flex items-center gap-2 text-[13px] font-medium">
            <LogoMark className="size-6" />
            Clyra
          </span>
          <Button asChild size="sm" variant="outline">
            <Link to="/login" search={{ redirect: location.href }}>
              Sign in
            </Link>
          </Button>
        </header>
        <main className="flex-1 overflow-y-auto">{children}</main>
      </div>
    ) : (
      <div className="min-h-0 flex-1 overflow-y-auto">{children}</div>
    );

  if (isPending) return shell(<div className="mx-auto max-w-3xl px-6 pt-16" />);
  if (isError || !doc)
    return shell(
      fallback ?? (
        <div className="flex flex-col items-center gap-2 px-6 pt-24 text-center text-sm text-muted-foreground">
          <FileText className="size-8" aria-hidden="true" />
          This document doesn't exist, isn't public, or you need to sign in to see it.
        </div>
      ),
    );

  return shell(
    <article className="mx-auto w-full max-w-3xl px-6 pt-10 pb-24">
      {doc.ancestors.length > 0 && (
        <nav
          aria-label="Breadcrumbs"
          className="mb-4 flex flex-wrap items-center gap-1 text-[13px]"
        >
          {doc.ancestors.map((a) => (
            <span key={a.id} className="flex items-center gap-1">
              <Link
                {...documentPath(workspaceKey, a)}
                className="flex items-center gap-1.5 text-muted-foreground hover:text-foreground"
              >
                <Icon icon={a.icon} />
                {a.title || "Untitled"}
              </Link>
              <ChevronRight className="size-3.5 text-muted-foreground" aria-hidden="true" />
            </span>
          ))}
        </nav>
      )}
      {doc.icon && <div className="mb-2 text-3xl">{doc.icon}</div>}
      <h1 className="text-3xl font-semibold tracking-tight">{doc.title || "Untitled"}</h1>
      <p className="mt-2 text-[12px] text-muted-foreground">Updated {shortDate(doc.updatedAt)}</p>
      <div className="mt-6">
        <LazyReadOnlyRichText
          key={doc.id}
          content={doc.body}
          label="Document body"
          className="text-[15px] leading-relaxed"
        />
      </div>
      {doc.pages.length > 0 && (
        <section className="mt-10">
          <h2 className="mb-2 text-[13px] font-medium text-muted-foreground">Pages</h2>
          <ul aria-label="Pages" className="flex flex-col gap-0.5">
            {doc.pages.map((p) => (
              <li key={p.id}>
                <Link
                  {...documentPath(workspaceKey, p)}
                  className="flex items-center gap-2 rounded-md px-2 py-1.5 text-[14px] hover:bg-accent"
                >
                  <Icon icon={p.icon} />
                  {p.title || "Untitled"}
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
    </article>,
  );
}
