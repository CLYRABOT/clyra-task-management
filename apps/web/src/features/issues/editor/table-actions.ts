import type { Editor } from "@tiptap/core";
import type { Node as PMNode } from "@tiptap/pm/model";
import type { EditorState } from "@tiptap/pm/state";
import {
  CellSelection,
  isInTable,
  moveTableColumn,
  moveTableRow,
  rowIsHeader,
  selectedRect,
  type TableMap,
} from "@tiptap/pm/tables";
import { copyText } from "#/shared/lib/clipboard.ts";

/** The table the selection is in, and the cell the selection starts at. */
export type TableTarget = {
  table: PMNode;
  /** Position just inside the table node. */
  tableStart: number;
  map: TableMap;
  row: number;
  col: number;
};

export function tableTarget(state: EditorState): TableTarget | null {
  if (!isInTable(state)) return null;
  const rect = selectedRect(state);
  return {
    table: rect.table,
    tableStart: rect.tableStart,
    map: rect.map,
    row: rect.top,
    col: rect.left,
  };
}

export const cellPos = (t: TableTarget, row: number, col: number) =>
  t.tableStart + t.map.positionAt(row, col, t.table);

const cellText = (t: TableTarget, row: number, col: number) =>
  t.table.nodeAt(t.map.positionAt(row, col, t.table))?.textContent ?? "";

/** Sorting and moving rebuild rows cell by cell, which needs a table without merged cells. */
export function hasMergedCells(table: PMNode): boolean {
  let merged = false;
  table.descendants((node) => {
    if ((node.attrs.colspan ?? 1) > 1 || (node.attrs.rowspan ?? 1) > 1) merged = true;
    return !merged;
  });
  return merged;
}

export function selectRow(editor: Editor, t: TableTarget, row: number) {
  const { doc, tr } = editor.state;
  const sel = CellSelection.rowSelection(
    doc.resolve(cellPos(t, row, 0)),
    doc.resolve(cellPos(t, row, t.map.width - 1)),
  );
  editor.view.dispatch(tr.setSelection(sel));
}

export function selectColumn(editor: Editor, t: TableTarget, col: number) {
  const { doc, tr } = editor.state;
  const sel = CellSelection.colSelection(
    doc.resolve(cellPos(t, 0, col)),
    doc.resolve(cellPos(t, t.map.height - 1, col)),
  );
  editor.view.dispatch(tr.setSelection(sel));
}

export function isHeaderRow(t: TableTarget, row: number): boolean {
  return rowIsHeader(t.map, t.table, row);
}

/** Tab-separated text, which pastes into spreadsheets and back into tables. */
export async function copyCells(t: TableTarget, which: "row" | "column", index: number) {
  const text =
    which === "row"
      ? Array.from({ length: t.map.width }, (_, c) => cellText(t, index, c)).join("\t")
      : Array.from({ length: t.map.height }, (_, r) => cellText(t, r, index)).join("\n");
  return copyText(text, which === "row" ? "Row copied" : "Column copied");
}

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

/** Sort body rows by one column (a header row stays on top, empty cells go last). */
export function sortByColumn(editor: Editor, t: TableTarget, col: number, dir: "asc" | "desc") {
  if (hasMergedCells(t.table)) return false;
  const rows: PMNode[] = [];
  t.table.forEach((row) => {
    rows.push(row);
  });
  const header = isHeaderRow(t, 0) ? rows.shift() : undefined;
  const key = (row: PMNode) => (col < row.childCount ? row.child(col).textContent.trim() : "");
  rows.sort((a, b) => {
    const ka = key(a);
    const kb = key(b);
    if (!ka || !kb) return ka ? -1 : kb ? 1 : 0;
    return collator.compare(ka, kb) * (dir === "asc" ? 1 : -1);
  });
  const sorted = t.table.type.create(t.table.attrs, header ? [header, ...rows] : rows);
  const from = t.tableStart - 1;
  editor.view.dispatch(editor.state.tr.replaceWith(from, from + t.table.nodeSize, sorted));
  return true;
}

export function moveRow(editor: Editor, t: TableTarget, by: -1 | 1) {
  const to = t.row + by;
  if (to < 0 || to >= t.map.height) return false;
  return moveTableRow({ from: t.row, to, select: true })(editor.state, editor.view.dispatch);
}

export function moveColumn(editor: Editor, t: TableTarget, by: -1 | 1) {
  const to = t.col + by;
  if (to < 0 || to >= t.map.width) return false;
  return moveTableColumn({ from: t.col, to, select: true })(editor.state, editor.view.dispatch);
}
