import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from "@clyra/ui/components/dropdown-menu";
import { toast } from "@clyra/ui/components/sonner";
import { type Editor, useEditorState } from "@tiptap/react";
import {
  ArrowDown,
  ArrowDownWideNarrow,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  ArrowUpNarrowWide,
  BetweenHorizontalEnd,
  BetweenHorizontalStart,
  BetweenVerticalEnd,
  BetweenVerticalStart,
  Copy,
  Ellipsis,
  EllipsisVertical,
  Sheet,
  Trash2,
} from "lucide-react";
import { type RefObject, useEffect, useState } from "react";
import {
  copyCells,
  hasMergedCells,
  isHeaderRow,
  moveColumn,
  moveRow,
  selectColumn,
  selectRow,
  sortByColumn,
  type TableTarget,
  tableTarget,
} from "./table-actions.ts";

const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);
const MOVE_KEYS = isMac ? "⌃⌥⇧" : "Ctrl Alt ⇧";

type Box = { top: number; left: number; width: number; height: number };

/** Where the current row, column and table sit inside `container`. */
function measure(editor: Editor, t: TableTarget, container: HTMLElement) {
  const cell = editor.view.nodeDOM(t.tableStart + t.map.positionAt(t.row, t.col, t.table));
  if (!(cell instanceof HTMLElement)) return null;
  const row = cell.closest("tr");
  const table = cell.closest("table");
  if (!row || !table) return null;
  const base = container.getBoundingClientRect();
  const box = (el: Element): Box => {
    const r = el.getBoundingClientRect();
    return { top: r.top - base.top, left: r.left - base.left, width: r.width, height: r.height };
  };
  return { cell: box(cell), row: box(row), table: box(table) };
}

/**
 * Grips on the row and column of the cell being edited, each with a menu of table actions
 * (insert, move, sort, copy, delete). Opening a menu selects the row or column it acts on.
 */
export function TableControls({
  editor,
  container,
}: {
  editor: Editor;
  container: RefObject<HTMLDivElement | null>;
}) {
  const [, setTick] = useState(0);
  const [open, setOpen] = useState<"row" | "column" | null>(null);
  const target = useEditorState({
    editor,
    selector: ({ editor: e }) => (e.isEditable ? tableTarget(e.state) : null),
    equalityFn: (a, b) =>
      a?.table === b?.table &&
      a?.row === b?.row &&
      a?.col === b?.col &&
      a?.tableStart === b?.tableStart,
  });
  // Layout can shift without a transaction (window resize, images loading).
  useEffect(() => {
    const onResize = () => setTick((n) => n + 1);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  if (!target || !container.current) return null;
  const box = measure(editor, target, container.current);
  if (!box) return null;

  // Every action reads the table again: the document may have changed since this render.
  const current = () => tableTarget(editor.state);
  const run = (fn: (t: TableTarget) => unknown) => () => {
    const t = current();
    if (t) fn(t);
    editor.commands.focus();
  };
  const merged = hasMergedCells(target.table);
  const header = target.row === 0 && isHeaderRow(target, 0);

  return (
    <>
      <DropdownMenu open={open === "row"} onOpenChange={(o) => setOpen(o ? "row" : null)}>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            aria-label="Row actions"
            onPointerDown={() => selectRow(editor, target, target.row)}
            onKeyDown={(e) => e.key === "Enter" && selectRow(editor, target, target.row)}
            style={{ top: box.row.top + box.row.height / 2 - 10, left: box.table.left - 7 }}
            className="table-grip absolute z-10 flex h-5 w-3.5 items-center justify-center rounded-full"
          >
            <EllipsisVertical className="size-3" aria-hidden="true" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent side="left" align="start" className="w-60 text-[13px]">
          {target.row === 0 && (
            <DropdownMenuItem onSelect={run(() => editor.chain().focus().toggleHeaderRow().run())}>
              <Sheet /> {header ? "Remove header" : "Make header"}
            </DropdownMenuItem>
          )}
          <DropdownMenuItem
            onSelect={run(async (t) => {
              await copyCells(t, "row", t.row);
              toast("Row copied");
            })}
          >
            <Copy /> Copy row
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={run(() => editor.chain().focus().addRowBefore().run())}>
            <BetweenHorizontalStart /> Insert row above
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={run(() => editor.chain().focus().addRowAfter().run())}>
            <BetweenHorizontalEnd /> Insert row below
          </DropdownMenuItem>
          {!merged && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                disabled={target.row === 0}
                onSelect={run((t) => moveRow(editor, t, -1))}
              >
                <ArrowUp /> Move up <DropdownMenuShortcut>{MOVE_KEYS} ↑</DropdownMenuShortcut>
              </DropdownMenuItem>
              <DropdownMenuItem
                disabled={target.row === target.map.height - 1}
                onSelect={run((t) => moveRow(editor, t, 1))}
              >
                <ArrowDown /> Move down <DropdownMenuShortcut>{MOVE_KEYS} ↓</DropdownMenuShortcut>
              </DropdownMenuItem>
            </>
          )}
          <DropdownMenuSeparator />
          <DropdownMenuItem
            variant="destructive"
            onSelect={run(() => editor.chain().focus().deleteRow().run())}
          >
            <Trash2 /> Delete row
          </DropdownMenuItem>
          <DropdownMenuItem
            variant="destructive"
            onSelect={run(() => editor.chain().focus().deleteTable().run())}
          >
            <Trash2 /> Delete table
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      <DropdownMenu open={open === "column"} onOpenChange={(o) => setOpen(o ? "column" : null)}>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            aria-label="Column actions"
            onPointerDown={() => selectColumn(editor, target, target.col)}
            onKeyDown={(e) => e.key === "Enter" && selectColumn(editor, target, target.col)}
            style={{ top: box.table.top - 7, left: box.cell.left + box.cell.width / 2 - 10 }}
            className="table-grip absolute z-10 flex h-3.5 w-5 items-center justify-center rounded-full"
          >
            <Ellipsis className="size-3" aria-hidden="true" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent side="bottom" align="start" className="w-60 text-[13px]">
          {!merged && (
            <>
              <DropdownMenuItem onSelect={run((t) => sortByColumn(editor, t, t.col, "asc"))}>
                <ArrowDownWideNarrow /> Sort ascending
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={run((t) => sortByColumn(editor, t, t.col, "desc"))}>
                <ArrowUpNarrowWide /> Sort descending
              </DropdownMenuItem>
              <DropdownMenuSeparator />
            </>
          )}
          <DropdownMenuItem
            onSelect={run(async (t) => {
              await copyCells(t, "column", t.col);
              toast("Column copied");
            })}
          >
            <Copy /> Copy column
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={run(() => editor.chain().focus().addColumnBefore().run())}>
            <BetweenVerticalStart /> Insert column before
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={run(() => editor.chain().focus().addColumnAfter().run())}>
            <BetweenVerticalEnd /> Insert column after
          </DropdownMenuItem>
          {!merged && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                disabled={target.col === 0}
                onSelect={run((t) => moveColumn(editor, t, -1))}
              >
                <ArrowLeft /> Move left <DropdownMenuShortcut>{MOVE_KEYS} ←</DropdownMenuShortcut>
              </DropdownMenuItem>
              <DropdownMenuItem
                disabled={target.col === target.map.width - 1}
                onSelect={run((t) => moveColumn(editor, t, 1))}
              >
                <ArrowRight /> Move right <DropdownMenuShortcut>{MOVE_KEYS} →</DropdownMenuShortcut>
              </DropdownMenuItem>
            </>
          )}
          <DropdownMenuSeparator />
          <DropdownMenuItem
            variant="destructive"
            onSelect={run(() => editor.chain().focus().deleteColumn().run())}
          >
            <Trash2 /> Delete column
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  );
}
