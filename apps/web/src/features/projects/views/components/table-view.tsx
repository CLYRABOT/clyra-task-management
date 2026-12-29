/**
 * The projects table, on TanStack Table: column order, visibility, pinning, sizing and sort are
 * the table's state, controlled by the saved view. On top of that: a sticky header you drag to
 * reorder and resize, a header menu (sort, filter, move, pin, hide), groups, and a footer that
 * calculates per column. Rows arrive filtered and sorted (the other layouts share that work).
 */
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@clyra/ui/components/dropdown-menu";
import { cn } from "@clyra/ui/lib/utils";
import {
  type Column,
  type ColumnPinningState,
  type ColumnSizingState,
  type ColumnVisibilityState,
  columnOrderingFeature,
  columnPinningFeature,
  columnResizingFeature,
  type columnResizingState,
  columnSizingFeature,
  columnVisibilityFeature,
  createColumnHelper,
  functionalUpdate,
  type Header,
  type OnChangeFn,
  rowSortingFeature,
  type SortingState,
  tableFeatures,
  useTable,
} from "@tanstack/react-table";
import { useVirtualizer } from "@tanstack/react-virtual";
import {
  ArrowDown,
  ArrowDownNarrowWide,
  ArrowLeftToLine,
  ArrowRightToLine,
  ArrowUp,
  ArrowUpNarrowWide,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  EyeOff,
  ListFilter,
  Pin,
  PinOff,
  Plus,
  X,
} from "lucide-react";
import {
  type CSSProperties,
  type DragEvent,
  type ReactNode,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { moveColumn } from "../model/columns-order.ts";
import { FIELDS } from "../model/fields.ts";
import { calculate, type RowGroup } from "../model/query.ts";
import type { ProjectRow } from "../model/rows.ts";
import {
  CALCULATIONS,
  type Calculation,
  COLUMN_IDS,
  type ColumnId,
  type ProjectsView,
  ROW_HEIGHTS,
} from "../model/views.ts";
import { type CellContext, COLUMNS } from "./columns.tsx";
import { ColumnFilterPicker, FILTERABLE, type FilterSources } from "./filter-menu.tsx";

const features = tableFeatures({
  columnOrderingFeature,
  columnVisibilityFeature,
  columnSizingFeature,
  columnResizingFeature,
  columnPinningFeature,
  rowSortingFeature,
});
type Features = typeof features;
type TableColumn = Column<Features, ProjectRow, unknown>;
type TableHeader = Header<Features, ProjectRow, unknown>;

const helper = createColumnHelper<Features, ProjectRow>();
const getRowId = (r: ProjectRow) => r.project.id;

type Props = {
  view: ProjectsView;
  groups: RowGroup[];
  rows: ProjectRow[];
  ctx: CellContext;
  sources: FilterSources;
  onChange: (patch: Partial<ProjectsView>) => void;
  onCreate?: () => void;
};

const IDLE_RESIZE: columnResizingState = {
  columnSizingStart: [],
  deltaOffset: null,
  deltaPercentage: null,
  isResizingColumn: false,
  startOffset: null,
  startSize: null,
};

/** The table instance with its state wired to the view. */
function useProjectsTable({ view, rows, ctx, onChange }: Props) {
  const columns = useMemo(
    () =>
      helper.columns(
        COLUMN_IDS.map((id) =>
          helper.display({
            id,
            header: FIELDS[id].label,
            size: COLUMNS[id].width,
            minSize: 80,
            maxSize: 800,
            enableHiding: id !== "name",
            cell: (info) => COLUMNS[id].cell(info.row.original, ctx),
          }),
        ),
      ),
    [ctx],
  );

  // Widths change on every pointer move while resizing: keep them here and save once at the end.
  const [sizing, setSizing] = useState<ColumnSizingState>(view.widths);
  const [resizing, setResizing] = useState<columnResizingState>(IDLE_RESIZE);
  const sizingRef = useRef(sizing);
  sizingRef.current = sizing;
  useEffect(() => {
    if (!resizing.isResizingColumn) setSizing(view.widths);
  }, [view.widths, resizing.isResizingColumn]);
  const commitSizing = (next: ColumnSizingState) => onChange({ widths: next });

  const visibility = useMemo<ColumnVisibilityState>(
    () => Object.fromEntries(view.hidden.filter((c) => c !== "name").map((c) => [c, false])),
    [view.hidden],
  );
  const pinning = useMemo<ColumnPinningState>(() => {
    const visible = view.columns.filter((c) => c === "name" || !view.hidden.includes(c));
    return { start: visible.slice(0, view.frozen), end: [] };
  }, [view.columns, view.hidden, view.frozen]);
  const sorting = useMemo<SortingState>(
    () => (view.sort ? [{ id: view.sort.column, desc: view.sort.dir === "desc" }] : []),
    [view.sort],
  );

  const onSortingChange: OnChangeFn<SortingState> = (u) => {
    const next = functionalUpdate(u, sorting)[0];
    onChange({
      sort: next ? { column: next.id as ColumnId, dir: next.desc ? "desc" : "asc" } : null,
    });
  };
  const onColumnSizingChange: OnChangeFn<ColumnSizingState> = (u) => {
    const next = functionalUpdate(u, sizingRef.current);
    setSizing(next);
    // A reset (double-click, menu) saves at once; a drag saves when it ends.
    if (!resizing.isResizingColumn) commitSizing(next);
  };
  const onColumnResizingChange: OnChangeFn<columnResizingState> = (u) => {
    const next = functionalUpdate(u, resizing);
    if (resizing.isResizingColumn && !next.isResizingColumn) commitSizing(sizingRef.current);
    setResizing(next);
  };

  return useTable({
    features,
    columns,
    data: rows,
    getRowId,
    // `rows` is already sorted by the view; the table only tracks the sort state.
    manualSorting: true,
    columnResizeMode: "onChange",
    state: {
      columnOrder: view.columns,
      columnVisibility: visibility,
      columnPinning: pinning,
      columnSizing: sizing,
      columnResizing: resizing,
      sorting,
    },
    onSortingChange,
    onColumnOrderChange: (u) =>
      onChange({ columns: functionalUpdate(u, view.columns) as ColumnId[] }),
    onColumnVisibilityChange: (u) => {
      const next = functionalUpdate(u, visibility);
      onChange({ hidden: COLUMN_IDS.filter((c) => next[c] === false) });
    },
    onColumnPinningChange: (u) =>
      onChange({ frozen: Math.min(3, functionalUpdate(u, pinning).start.length) }),
    onColumnSizingChange,
    onColumnResizingChange,
  });
}

type ProjectsTable = ReturnType<typeof useProjectsTable>;

type Item =
  { kind: "group"; key: string; group: RowGroup } | { kind: "row"; key: string; row: ProjectRow };

const HEADER_H = 37;
const GROUP_H = 37;
const NEW_ROW_H = 37;
const FOOTER_H = 33;

export function TableView(props: Props) {
  const { view, groups, rows, sources, onChange, onCreate } = props;
  const table = useProjectsTable(props);
  const headers = table.getHeaderGroups()[0]?.headers ?? [];
  const order = headers.map((h) => h.column.id as ColumnId);
  const [drag, setDrag] = useState<{ column: ColumnId; over: number | null } | null>(null);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const height = ROW_HEIGHTS.find((h) => h.id === view.rowHeight)?.px ?? 44;
  const rowById = new Map(table.getRowModel().rows.map((r) => [r.id, r]));
  const grouped = view.groupBy !== "none";

  // The two-region pinning API, as sticky CSS: offsets come from the table's column sizes.
  const pinStyle = (column: TableColumn): CSSProperties | undefined =>
    column.getIsPinned() === "start"
      ? { position: "sticky", insetInlineStart: column.getStart("start") }
      : undefined;
  const pinClass = (column: TableColumn) =>
    column.getIsPinned() === "start" &&
    cn("z-[2]", column.getIsLastColumn("start") && "shadow-[inset_-1px_0_0_var(--border)]");

  // Reorder: where the dragged column lands among the visible ones (the name stays first).
  const dropIndex = (e: DragEvent, i: number) => {
    const rect = e.currentTarget.getBoundingClientRect();
    return Math.max(1, e.clientX > rect.left + rect.width / 2 ? i + 1 : i);
  };
  const drop = () => {
    if (drag && drag.over !== null) {
      const from = order.indexOf(drag.column);
      const to = drag.over > from ? drag.over - 1 : drag.over;
      if (to !== from) table.setColumnOrder(moveColumn(view, drag.column, to));
    }
    setDrag(null);
  };

  const toggleGroup = (key: string) =>
    setCollapsed((s) => {
      const next = new Set(s);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  // Groups and rows as one flat list, so only what is on screen renders (a few dozen rows
  // however many projects there are). A project in several teams shows once per team.
  const items = useMemo<Item[]>(() => {
    const out: Item[] = [];
    for (const g of groups) {
      if (grouped) out.push({ kind: "group", key: `g:${g.key}`, group: g });
      if (grouped && collapsed.has(g.key)) continue;
      for (const r of g.rows) out.push({ kind: "row", key: `${g.key}:${r.project.id}`, row: r });
    }
    return out;
  }, [groups, grouped, collapsed]);
  const scroller = useRef<HTMLDivElement>(null);
  const virtualizer = useVirtualizer({
    count: items.length,
    getScrollElement: () => scroller.current,
    // Rows are a fixed height plus their 1px border; the header sits above the list.
    estimateSize: (i) => (items[i]?.kind === "group" ? GROUP_H : height + 1),
    getItemKey: (i) => items[i]?.key ?? i,
    paddingStart: HEADER_H,
    overscan: 8,
  });
  const virtual = virtualizer.getVirtualItems();
  const padTop = Math.max(0, (virtual[0]?.start ?? HEADER_H) - HEADER_H);
  const padBottom = Math.max(
    0,
    virtualizer.getTotalSize() - (virtual.at(-1)?.end ?? virtualizer.getTotalSize()),
  );
  // Keeps the footer at the bottom of the panel when the rows don't fill it.
  const filler = Math.max(
    0,
    (virtualizer.scrollRect?.height ?? 0) -
      virtualizer.getTotalSize() -
      (onCreate ? NEW_ROW_H : 0) -
      FOOTER_H,
  );

  const span = headers.length + 1;
  const bodyRow = (r: ProjectRow, key: string): ReactNode => {
    const row = rowById.get(r.project.id);
    if (!row) return null;
    return (
      <tr key={key} className="group/row">
        {row.getVisibleCells().map((cell, i) => {
          const id = cell.column.id as ColumnId;
          return (
            <td
              key={cell.id}
              style={pinStyle(cell.column)}
              className={cn(
                "border-b bg-background p-0 group-hover/row:bg-subtle",
                i > 0 && "border-l border-l-border/50",
                pinClass(cell.column),
              )}
            >
              <div
                className={cn("flex min-w-0 overflow-hidden", FIELDS[id].numeric && "justify-end")}
                style={{ height }}
              >
                <table.FlexRender cell={cell} />
              </div>
            </td>
          );
        })}
        <td className="border-b bg-background p-0 group-hover/row:bg-subtle" />
      </tr>
    );
  };

  return (
    <div ref={scroller} className="relative min-h-0 flex-1 overflow-auto">
      <table
        className="border-separate border-spacing-0 text-[13px]"
        style={{ tableLayout: "fixed", width: table.getTotalSize() + 44, minWidth: "100%" }}
      >
        <colgroup>
          {headers.map((h) => (
            <col key={h.id} style={{ width: h.getSize() }} />
          ))}
          <col />
        </colgroup>
        <thead>
          <tr>
            {headers.map((h, i) => (
              <HeaderCell
                key={h.id}
                header={h}
                index={i}
                count={headers.length}
                table={table}
                view={view}
                sources={sources}
                onChange={onChange}
                style={pinStyle(h.column)}
                className={cn(pinClass(h.column), h.column.getIsPinned() && "z-[4]")}
                dragging={drag?.column === h.column.id}
                dropBefore={drag?.over === i && drag.column !== h.column.id}
                dropAfter={i === headers.length - 1 && drag?.over === headers.length}
                onDragStart={() => setDrag({ column: h.column.id as ColumnId, over: null })}
                onDragOver={(e) => {
                  if (!drag) return;
                  e.preventDefault();
                  const over = dropIndex(e, i);
                  if (over !== drag.over) setDrag({ ...drag, over });
                }}
                onDrop={drop}
                onDragEnd={() => setDrag(null)}
              />
            ))}
            <th className="sticky top-0 z-[3] border-b bg-background p-0">
              <AddColumnMenu table={table} />
            </th>
          </tr>
        </thead>
        <tbody>
          {padTop > 0 && (
            <tr>
              <td colSpan={span} style={{ height: padTop }} className="p-0" />
            </tr>
          )}
          {virtual.map((v) => {
            const item = items[v.index];
            if (!item) return null;
            if (item.kind === "row") return bodyRow(item.row, item.key);
            const { group: g } = item;
            const isCollapsed = collapsed.has(g.key);
            return (
              <tr key={item.key}>
                <td colSpan={span} className="border-b bg-muted/40 p-0">
                  <button
                    type="button"
                    aria-expanded={!isCollapsed}
                    onClick={() => toggleGroup(g.key)}
                    className="sticky left-0 flex h-9 items-center gap-2 px-3 text-[13px] font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring/40 focus-visible:ring-inset"
                  >
                    {isCollapsed ? (
                      <ChevronRight className="size-3.5 text-muted-foreground" aria-hidden="true" />
                    ) : (
                      <ChevronDown className="size-3.5 text-muted-foreground" aria-hidden="true" />
                    )}
                    {g.label}
                    <span className="text-muted-foreground tabular-nums">{g.rows.length}</span>
                  </button>
                </td>
              </tr>
            );
          })}
          {padBottom > 0 && (
            <tr>
              <td colSpan={span} style={{ height: padBottom }} className="p-0" />
            </tr>
          )}
        </tbody>
        {onCreate && (
          <tbody>
            <tr>
              <td colSpan={span} className="border-b p-0">
                <button
                  type="button"
                  onClick={onCreate}
                  className="sticky left-0 flex h-9 items-center gap-2 px-3 text-[13px] text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/40 focus-visible:ring-inset"
                >
                  <Plus className="size-3.5" aria-hidden="true" />
                  New project
                </button>
              </td>
            </tr>
          </tbody>
        )}
        {filler > 0 && (
          <tbody>
            <tr>
              <td colSpan={span} style={{ height: filler }} className="p-0" />
            </tr>
          </tbody>
        )}
        <tfoot>
          <tr>
            {headers.map((h) => {
              const id = h.column.id as ColumnId;
              return (
                <td
                  key={h.id}
                  style={pinStyle(h.column)}
                  className={cn(
                    "sticky bottom-0 z-[3] border-t bg-background p-0",
                    pinClass(h.column),
                    h.column.getIsPinned() && "z-[4]",
                  )}
                >
                  <FooterCell
                    column={id}
                    rows={rows}
                    calc={view.calc[id]}
                    onChange={(calc) => {
                      const { [id]: _, ...rest } = view.calc;
                      onChange({ calc: calc ? { ...rest, [id]: calc } : rest });
                    }}
                  />
                </td>
              );
            })}
            <td className="sticky bottom-0 z-[3] border-t bg-background p-0" />
          </tr>
        </tfoot>
      </table>
    </div>
  );
}

function HeaderCell({
  header,
  index,
  count,
  table,
  view,
  sources,
  onChange,
  style,
  className,
  dragging,
  dropBefore,
  dropAfter,
  onDragStart,
  onDragOver,
  onDrop,
  onDragEnd,
}: {
  header: TableHeader;
  index: number;
  count: number;
  table: ProjectsTable;
  view: ProjectsView;
  sources: FilterSources;
  onChange: (patch: Partial<ProjectsView>) => void;
  style: CSSProperties | undefined;
  className: string | false | undefined;
  dragging: boolean;
  dropBefore: boolean;
  dropAfter: boolean;
  onDragStart: () => void;
  onDragOver: (e: DragEvent<HTMLTableCellElement>) => void;
  onDrop: () => void;
  onDragEnd: () => void;
}) {
  const column = header.column;
  const id = column.id as ColumnId;
  const [menu, setMenu] = useState(false);
  const [filtering, setFiltering] = useState(false);
  // Set when "Filter column" closes the menu, so the picker can take focus instead of the header.
  const toFilter = useRef(false);
  const headerButton = useRef<HTMLButtonElement>(null);
  const Icon = COLUMNS[id].icon;
  const field = FIELDS[id];
  const sort = column.getIsSorted();
  const isName = id === "name";
  const lastPinned = column.getIsPinned() === "start" && column.getIsLastColumn("start");
  const filterable = FILTERABLE.includes(id);
  const resize = header.getResizeHandler();

  return (
    <th
      scope="col"
      style={style}
      aria-sort={sort ? ARIA_SORT[sort] : undefined}
      draggable={!isName && !column.getIsResizing()}
      onDragStart={(e) => {
        e.dataTransfer.effectAllowed = "move";
        e.dataTransfer.setData("text/plain", field.label);
        onDragStart();
      }}
      onDragOver={onDragOver}
      onDrop={(e) => {
        e.preventDefault();
        onDrop();
      }}
      onDragEnd={onDragEnd}
      className={cn(
        "group/th sticky top-0 z-[3] h-9 border-b bg-background p-0 text-left font-normal",
        index > 0 && "border-l border-l-border/50",
        dragging && "opacity-50",
        className,
      )}
    >
      {dropBefore && <DropMarker side="before" />}
      {dropAfter && <DropMarker side="after" />}
      <button
        ref={headerButton}
        type="button"
        aria-haspopup="menu"
        aria-expanded={menu}
        data-state={menu ? "open" : "closed"}
        onClick={() => setMenu((m) => !m)}
        className={cn(
          "flex h-full w-full min-w-0 items-center gap-1.5 px-3 text-[12px] text-muted-foreground outline-none hover:bg-accent/50 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/40 focus-visible:ring-inset data-[state=open]:bg-accent/60",
          !isName && "cursor-grab active:cursor-grabbing",
          field.numeric && "justify-end",
        )}
      >
        <Icon className="size-3.5 shrink-0" aria-hidden="true" />
        <span className="truncate">{field.label}</span>
        <HeaderMarks
          sort={sort}
          filtered={view.filters.some((f) => f.column === id)}
          pinned={lastPinned}
        />
      </button>
      <DropdownMenu open={menu} onOpenChange={setMenu}>
        {/* The menu opens from the header button's click: a Radix trigger acts on pointer down and
            cancels it, which would stop the header from being dragged. This only anchors it. */}
        <DropdownMenuTrigger asChild>
          <span aria-hidden="true" tabIndex={-1} className="pointer-events-none absolute inset-0" />
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="start"
          className="w-52"
          onCloseAutoFocus={(e) => {
            e.preventDefault();
            if (toFilter.current) {
              toFilter.current = false;
              setFiltering(true);
            } else headerButton.current?.focus();
          }}
        >
          <HeaderMenuItems
            column={column}
            index={index}
            count={count}
            table={table}
            view={view}
            filterable={filterable}
            pinned={lastPinned}
            onFilter={() => {
              toFilter.current = true;
            }}
          />
        </DropdownMenuContent>
      </DropdownMenu>
      {filterable && (
        <ColumnFilterPicker
          column={id}
          view={view}
          sources={sources}
          open={filtering}
          onOpenChange={setFiltering}
          onChange={(filters) => onChange({ filters })}
        >
          {/* Anchors the value list under the header; the header button is the real control. */}
          <span
            aria-hidden="true"
            tabIndex={-1}
            className="pointer-events-none absolute inset-x-0 bottom-0 h-0"
          />
        </ColumnFilterPicker>
      )}
      {/* A mouse and touch grip, as the table's resize handler expects; reset from the menu. */}
      <span
        aria-hidden="true"
        onMouseDown={(e) => {
          e.stopPropagation();
          resize(e);
        }}
        onTouchStart={(e) => {
          e.stopPropagation();
          resize(e);
        }}
        onDoubleClick={() => column.resetSize()}
        data-resizing={column.getIsResizing() || undefined}
        className="absolute inset-y-0 -right-1 z-10 w-2 cursor-col-resize touch-none after:absolute after:inset-y-2 after:left-1/2 after:w-0.5 after:-translate-x-1/2 after:rounded after:bg-primary after:opacity-0 hover:after:opacity-100 data-[resizing]:after:opacity-100"
      />
    </th>
  );
}

const ARIA_SORT = { asc: "ascending", desc: "descending" } as const;

function DropMarker({ side }: { side: "before" | "after" }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "absolute inset-y-1 z-10 w-0.5 rounded bg-primary",
        side === "before" ? "-left-px" : "-right-px",
      )}
    />
  );
}

/** Sort, filter and pin markers after the column name. */
function HeaderMarks({
  sort,
  filtered,
  pinned,
}: {
  sort: false | "asc" | "desc";
  filtered: boolean;
  pinned: boolean;
}) {
  return (
    <>
      {sort === "asc" && (
        <ArrowUp className="size-3 shrink-0 text-foreground" aria-label="Sorted ascending" />
      )}
      {sort === "desc" && (
        <ArrowDown className="size-3 shrink-0 text-foreground" aria-label="Sorted descending" />
      )}
      {filtered && <ListFilter className="size-3 shrink-0 text-primary" aria-label="Filtered" />}
      {pinned && (
        <Pin
          className="ml-auto size-3 shrink-0 opacity-0 group-hover/th:opacity-60"
          aria-label="Pinned"
        />
      )}
    </>
  );
}

/** The header menu: sort, filter, move, pin, width and visibility for one column. */
function HeaderMenuItems({
  column,
  index,
  count,
  table,
  view,
  filterable,
  pinned,
  onFilter,
}: {
  column: TableColumn;
  index: number;
  count: number;
  table: ProjectsTable;
  view: ProjectsView;
  filterable: boolean;
  /** The column is the last pinned one. */
  pinned: boolean;
  onFilter: () => void;
}) {
  const id = column.id as ColumnId;
  const sort = column.getIsSorted();
  const last = count - 1;
  const move = (to: number) => table.setColumnOrder(moveColumn(view, id, to));
  const pinTo = (n: number) => {
    const visible = table.getVisibleLeafColumns().map((c) => c.id);
    table.setColumnPinning({ start: visible.slice(0, n), end: [] });
  };
  return (
    <>
      <DropdownMenuLabel className="text-[11px] text-muted-foreground">
        {FIELDS[id].label}
      </DropdownMenuLabel>
      <DropdownMenuItem onSelect={() => column.toggleSorting(false)}>
        <ArrowUpNarrowWide aria-hidden="true" />
        Ascending
      </DropdownMenuItem>
      <DropdownMenuItem onSelect={() => column.toggleSorting(true)}>
        <ArrowDownNarrowWide aria-hidden="true" />
        Descending
      </DropdownMenuItem>
      {sort && (
        <DropdownMenuItem onSelect={() => column.clearSorting()}>
          <X aria-hidden="true" />
          No sorting
        </DropdownMenuItem>
      )}
      {filterable && (
        <>
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={onFilter}>
            <ListFilter aria-hidden="true" />
            Filter column…
          </DropdownMenuItem>
        </>
      )}
      {id !== "name" && (
        <>
          <DropdownMenuSeparator />
          <DropdownMenuItem disabled={index <= 1} onSelect={() => move(index - 1)}>
            <ChevronLeft aria-hidden="true" />
            Move left
          </DropdownMenuItem>
          <DropdownMenuItem disabled={index >= last} onSelect={() => move(index + 1)}>
            <ChevronRight aria-hidden="true" />
            Move right
          </DropdownMenuItem>
          <DropdownMenuItem disabled={index <= 1} onSelect={() => move(1)}>
            <ArrowLeftToLine aria-hidden="true" />
            Move to start
          </DropdownMenuItem>
          <DropdownMenuItem disabled={index >= last} onSelect={() => move(last)}>
            <ArrowRightToLine aria-hidden="true" />
            Move to end
          </DropdownMenuItem>
        </>
      )}
      <DropdownMenuSeparator />
      {index < 3 && (
        <DropdownMenuItem onSelect={() => pinTo(pinned ? index : index + 1)}>
          {pinned ? <PinOff aria-hidden="true" /> : <Pin aria-hidden="true" />}
          {pinned ? "Unpin column" : "Pin up to here"}
        </DropdownMenuItem>
      )}
      {view.widths[id] && (
        <DropdownMenuItem onSelect={() => column.resetSize()}>
          <ArrowLeftToLine aria-hidden="true" />
          Reset width
        </DropdownMenuItem>
      )}
      {column.getCanHide() && (
        <DropdownMenuItem onSelect={() => column.toggleVisibility(false)}>
          <EyeOff aria-hidden="true" />
          Hide column
        </DropdownMenuItem>
      )}
    </>
  );
}

function FooterCell({
  column,
  rows,
  calc,
  onChange,
}: {
  column: ColumnId;
  rows: ProjectRow[];
  calc: Calculation | undefined;
  onChange: (calc: Calculation | null) => void;
}) {
  const label = CALCULATIONS.find((c) => c.id === calc)?.label;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label={
            calc
              ? `${FIELDS[column].label}: ${label} ${calculate(rows, column, calc)}`
              : `Calculate ${FIELDS[column].label.toLowerCase()}`
          }
          className={cn(
            "group/calc flex h-8 w-full items-center justify-end gap-1.5 px-3 text-[12px] outline-none hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-ring/40 focus-visible:ring-inset data-[state=open]:bg-accent/60",
            column === "name" && "justify-start",
          )}
        >
          {calc ? (
            <>
              <span className="text-muted-foreground">{label}</span>
              <span className="font-medium tabular-nums">{calculate(rows, column, calc)}</span>
            </>
          ) : column === "name" ? (
            <span className="text-muted-foreground">
              {rows.length} {rows.length === 1 ? "project" : "projects"}
            </span>
          ) : (
            <span className="flex items-center gap-1 text-muted-foreground opacity-0 group-hover/calc:opacity-100 group-focus-visible/calc:opacity-100">
              Calculate
              <ChevronDown className="size-3" aria-hidden="true" />
            </span>
          )}
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-40">
        <DropdownMenuRadioGroup
          value={calc ?? "none"}
          onValueChange={(v) => onChange(v === "none" ? null : (v as Calculation))}
        >
          <DropdownMenuRadioItem value="none">None</DropdownMenuRadioItem>
          {CALCULATIONS.map((c) => (
            <DropdownMenuRadioItem key={c.id} value={c.id}>
              {c.label}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** The "+" after the last column: shows and hides columns through the table. */
function AddColumnMenu({ table }: { table: ProjectsTable }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label="Show or hide columns"
          className="flex h-9 w-11 items-center justify-center text-muted-foreground outline-none hover:bg-accent/50 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/40 focus-visible:ring-inset data-[state=open]:bg-accent/60"
        >
          <Plus className="size-3.5" aria-hidden="true" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="max-h-96 w-52 overflow-y-auto">
        <DropdownMenuLabel className="text-[11px] text-muted-foreground">Columns</DropdownMenuLabel>
        {table
          .getAllLeafColumns()
          .filter((c) => c.getCanHide())
          .map((c) => {
            const id = c.id as ColumnId;
            const Icon = COLUMNS[id].icon;
            return (
              <DropdownMenuCheckboxItem
                key={id}
                checked={c.getIsVisible()}
                onSelect={(e) => e.preventDefault()}
                onCheckedChange={(on) => c.toggleVisibility(on)}
              >
                <Icon className="text-muted-foreground" aria-hidden="true" />
                {FIELDS[id].label}
              </DropdownMenuCheckboxItem>
            );
          })}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
