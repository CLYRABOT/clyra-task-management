/** Documents page view state: filter, display options and which parents are expanded. */
import { Store } from "@tanstack/react-store";
import { type DocumentFilter, EMPTY_DOCUMENT_FILTER } from "./model/rows.ts";

export type DocumentsView = {
  filter: DocumentFilter;
  showViewed: boolean;
  showNonMatchingParents: boolean;
  expanded: ReadonlySet<string>;
};

export const documentsView = new Store<DocumentsView>({
  filter: EMPTY_DOCUMENT_FILTER,
  showViewed: false,
  showNonMatchingParents: true,
  expanded: new Set<string>(),
});

export function setDocumentsView(patch: Partial<DocumentsView>) {
  documentsView.setState((s) => ({ ...s, ...patch }));
}

export function toggleExpanded(id: string) {
  documentsView.setState((s) => {
    const expanded = new Set(s.expanded);
    if (expanded.has(id)) expanded.delete(id);
    else expanded.add(id);
    return { ...s, expanded };
  });
}
