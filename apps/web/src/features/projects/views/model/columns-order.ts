/** Column order operations on the full column list, given moves in terms of visible columns. */
import type { ColumnId, ProjectsView } from "./views.ts";

export const visibleColumns = (view: Pick<ProjectsView, "columns" | "hidden">): ColumnId[] =>
  view.columns.filter((c) => c === "name" || !view.hidden.includes(c));

/**
 * Moves `id` so it lands at `to` among the visible columns. Hidden columns keep their place
 * relative to the visible ones around them. The name column stays first.
 */
export function moveColumn(
  view: Pick<ProjectsView, "columns" | "hidden">,
  id: ColumnId,
  to: number,
): ColumnId[] {
  if (id === "name") return view.columns;
  const visible = visibleColumns(view).filter((c) => c !== id);
  const at = Math.max(1, Math.min(to, visible.length));
  const before = visible[at - 1] as ColumnId;
  const rest = view.columns.filter((c) => c !== id);
  const index = rest.indexOf(before) + 1;
  return [...rest.slice(0, index), id, ...rest.slice(index)];
}
