/**
 * The Manage view panel: everything about the open view in one place (name, layout, columns,
 * pinning, row height, sort, grouping) plus duplicate, export and delete.
 */
import { Button } from "@clyra/ui/components/button";
import { Input } from "@clyra/ui/components/input";
import { Label } from "@clyra/ui/components/label";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@clyra/ui/components/sheet";
import { Switch } from "@clyra/ui/components/switch";
import { cn } from "@clyra/ui/lib/utils";
import { Copy, Download, Eye, EyeOff, GripVertical, Trash2 } from "lucide-react";
import { type ReactNode, useId, useState } from "react";
import { SelectPicker } from "#/features/issues/index.ts";
import { moveColumn, visibleColumns } from "../model/columns-order.ts";
import { FIELDS } from "../model/fields.ts";
import { toCsv } from "../model/query.ts";
import type { ProjectRow } from "../model/rows.ts";
import {
  COLUMN_IDS,
  type ColumnId,
  GROUPINGS,
  LAYOUTS,
  type ProjectsView,
  ROW_HEIGHTS,
} from "../model/views.ts";
import { deleteView, duplicateView } from "../store/views-store.ts";
import { LAYOUT_ICONS } from "./bits.tsx";
import { COLUMNS } from "./columns.tsx";

export function ManageView({
  open,
  onOpenChange,
  workspaceId,
  view,
  rows,
  canDelete,
  onChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  workspaceId: string;
  view: ProjectsView;
  /** What the view shows now, for the CSV. */
  rows: ProjectRow[];
  canDelete: boolean;
  onChange: (patch: Partial<ProjectsView>) => void;
}) {
  const nameId = useId();
  const exportCsv = () => {
    const blob = new Blob([toCsv(rows, visibleColumns(view))], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${view.name.replace(/[^\w -]+/g, "").trim() || "projects"}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="flex w-full flex-col gap-0 p-0 sm:max-w-sm">
        <SheetHeader className="border-b p-4">
          <SheetTitle className="text-[15px]">Manage view</SheetTitle>
          <SheetDescription className="text-[12px]">
            Saved in this browser for this workspace.
          </SheetDescription>
        </SheetHeader>
        <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto p-4 text-[13px]">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={nameId} className="text-[12px] text-muted-foreground">
              Name
            </Label>
            <Input
              id={nameId}
              defaultValue={view.name}
              key={view.id}
              maxLength={60}
              className="h-8"
              onBlur={(e) => {
                const name = e.target.value.trim();
                if (name && name !== view.name) onChange({ name });
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter") e.currentTarget.blur();
              }}
            />
          </div>

          <Section title="Layout">
            <fieldset className="grid grid-cols-4 gap-1.5" aria-label="Layout">
              {LAYOUTS.map((l) => {
                const Icon = LAYOUT_ICONS[l.id];
                const on = view.layout === l.id;
                return (
                  <button
                    key={l.id}
                    type="button"
                    aria-pressed={on}
                    title={l.hint}
                    onClick={() => onChange({ layout: l.id })}
                    className={cn(
                      "flex flex-col items-center gap-1 rounded-lg border py-2 text-[11px] text-muted-foreground outline-none hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-ring/40",
                      on && "border-primary/60 bg-primary/5 text-foreground",
                    )}
                  >
                    <Icon className="size-4" aria-hidden="true" />
                    {l.label}
                  </button>
                );
              })}
            </fieldset>
          </Section>

          <Section title="Show">
            <Row label="Completed and canceled">
              <Switch
                aria-label="Show completed and canceled projects"
                checked={!view.hideClosed}
                onCheckedChange={(on) => onChange({ hideClosed: !on })}
              />
            </Row>
            {["table", "portfolio", "gallery", "timeline"].includes(view.layout) && (
              <Row label="Group by">
                <SelectPicker
                  label="Group by"
                  className="h-7 w-40"
                  value={view.groupBy}
                  onChange={(v) => onChange({ groupBy: v as ProjectsView["groupBy"] })}
                  options={GROUPINGS.map((g) => ({ value: g.id, label: g.label }))}
                  searchPlaceholder="Search groupings…"
                />
              </Row>
            )}
            <Row label="Sort by">
              <span className="flex items-center gap-1">
                <SelectPicker
                  label="Sort by"
                  className="h-7 w-32"
                  value={view.sort?.column ?? "none"}
                  onChange={(v) =>
                    onChange({
                      sort:
                        v === "none"
                          ? null
                          : { column: v as ColumnId, dir: view.sort?.dir ?? "asc" },
                    })
                  }
                  options={[
                    { value: "none", label: "Manual" },
                    ...COLUMN_IDS.map((c) => ({ value: c, label: FIELDS[c].label })),
                  ]}
                  searchPlaceholder="Search fields…"
                />
                {view.sort && (
                  <Button
                    variant="outline"
                    size="xs"
                    className="h-7 w-14"
                    onClick={() =>
                      view.sort &&
                      onChange({
                        sort: { ...view.sort, dir: view.sort.dir === "asc" ? "desc" : "asc" },
                      })
                    }
                  >
                    {view.sort.dir === "asc" ? "Asc" : "Desc"}
                  </Button>
                )}
              </span>
            </Row>
          </Section>

          {view.layout === "table" && (
            <>
              <Section title="Table">
                <Row label="Row height">
                  <Segmented
                    label="Row height"
                    value={view.rowHeight}
                    options={ROW_HEIGHTS.map((h) => ({ value: h.id, label: h.label }))}
                    onChange={(rowHeight) => onChange({ rowHeight })}
                  />
                </Row>
                <Row label="Pinned columns">
                  <Segmented
                    label="Pinned columns"
                    value={String(view.frozen)}
                    options={["0", "1", "2", "3"].map((n) => ({ value: n, label: n }))}
                    onChange={(n) => onChange({ frozen: Number(n) })}
                  />
                </Row>
                {Object.keys(view.widths).length > 0 && (
                  <Button
                    variant="outline"
                    size="xs"
                    className="h-7 self-start"
                    onClick={() => onChange({ widths: {} })}
                  >
                    Reset column widths
                  </Button>
                )}
              </Section>
              <Section title="Columns" hint="Drag to reorder">
                <ColumnList view={view} onChange={onChange} />
              </Section>
            </>
          )}
        </div>
        <div className="flex flex-wrap gap-2 border-t p-4">
          <Button
            variant="outline"
            size="xs"
            className="h-7 gap-1.5"
            onClick={() => duplicateView(workspaceId, view.id)}
          >
            <Copy className="size-3.5" aria-hidden="true" />
            Duplicate
          </Button>
          <Button variant="outline" size="xs" className="h-7 gap-1.5" onClick={exportCsv}>
            <Download className="size-3.5" aria-hidden="true" />
            Export CSV
          </Button>
          {canDelete && (
            <Button
              variant="outline"
              size="xs"
              className="ml-auto h-7 gap-1.5 text-destructive hover:text-destructive"
              onClick={() => {
                deleteView(workspaceId, view.id);
                onOpenChange(false);
              }}
            >
              <Trash2 className="size-3.5" aria-hidden="true" />
              Delete view
            </Button>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}

function Section({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-2">
      <h3 className="flex items-baseline justify-between text-[11px] font-medium tracking-wide text-muted-foreground uppercase">
        {title}
        {hint && <span className="font-normal tracking-normal normal-case">{hint}</span>}
      </h3>
      {children}
    </section>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-h-8 items-center justify-between gap-3">
      <span>{label}</span>
      {children}
    </div>
  );
}

function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: { value: T; label: string }[];
  onChange: (value: T) => void;
}) {
  return (
    <fieldset className="flex items-center rounded-md border p-0.5" aria-label={label}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          aria-pressed={value === o.value}
          onClick={() => onChange(o.value)}
          className="h-6 min-w-6 rounded px-2 text-[12px] text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/40 aria-pressed:bg-accent aria-pressed:text-foreground"
        >
          {o.label}
        </button>
      ))}
    </fieldset>
  );
}

/** Every column with a visibility toggle, in order; drag rows to reorder. */
function ColumnList({
  view,
  onChange,
}: {
  view: ProjectsView;
  onChange: (patch: Partial<ProjectsView>) => void;
}) {
  const [dragging, setDragging] = useState<ColumnId | null>(null);
  const [over, setOver] = useState<ColumnId | null>(null);

  // Reorders the full list (hidden columns included), keeping the name first.
  const drop = (target: ColumnId) => {
    if (!dragging || dragging === target || target === "name") return;
    const rest = view.columns.filter((c) => c !== dragging);
    const at = rest.indexOf(target);
    const from = view.columns.indexOf(dragging);
    const to = view.columns.indexOf(target);
    const columns = [...rest];
    columns.splice(from < to ? at + 1 : at, 0, dragging);
    onChange({ columns });
  };

  return (
    <ul className="flex flex-col rounded-lg border">
      {view.columns.map((c) => {
        const Icon = COLUMNS[c].icon;
        const hidden = c !== "name" && view.hidden.includes(c);
        const isName = c === "name";
        return (
          <li
            key={c}
            draggable={!isName}
            onDragStart={(e) => {
              e.dataTransfer.effectAllowed = "move";
              e.dataTransfer.setData("text/plain", FIELDS[c].label);
              setDragging(c);
            }}
            onDragOver={(e) => {
              if (!dragging || isName) return;
              e.preventDefault();
              setOver(c);
            }}
            onDrop={(e) => {
              e.preventDefault();
              drop(c);
              setDragging(null);
              setOver(null);
            }}
            onDragEnd={() => {
              setDragging(null);
              setOver(null);
            }}
            className={cn(
              "flex h-8 items-center gap-2 border-b px-2 last:border-b-0",
              !isName && "cursor-grab active:cursor-grabbing",
              dragging === c && "opacity-40",
              over === c && dragging !== c && "bg-primary/5",
            )}
          >
            <GripVertical
              className={cn("size-3.5 text-muted-foreground/60", isName && "invisible")}
              aria-hidden="true"
            />
            <Icon className="size-3.5 text-muted-foreground" aria-hidden="true" />
            <span className={cn("flex-1 truncate", hidden && "text-muted-foreground")}>
              {FIELDS[c].label}
            </span>
            {isName ? (
              <span className="text-[11px] text-muted-foreground">Always shown</span>
            ) : (
              <>
                <MoveButtons view={view} column={c} onChange={onChange} />
                <button
                  type="button"
                  aria-label={hidden ? `Show ${FIELDS[c].label}` : `Hide ${FIELDS[c].label}`}
                  aria-pressed={!hidden}
                  onClick={() =>
                    onChange({
                      hidden: hidden ? view.hidden.filter((h) => h !== c) : [...view.hidden, c],
                    })
                  }
                  className="flex size-6 items-center justify-center rounded text-muted-foreground hover:bg-accent hover:text-foreground"
                >
                  {hidden ? (
                    <EyeOff className="size-3.5" aria-hidden="true" />
                  ) : (
                    <Eye className="size-3.5" aria-hidden="true" />
                  )}
                </button>
              </>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/** Keyboard reordering for the list: visible columns move among the visible ones. */
function MoveButtons({
  view,
  column,
  onChange,
}: {
  view: ProjectsView;
  column: ColumnId;
  onChange: (patch: Partial<ProjectsView>) => void;
}) {
  const visible = visibleColumns(view);
  const i = visible.indexOf(column);
  if (i < 0) return null;
  return (
    <span className="sr-only focus-within:not-sr-only focus-within:flex focus-within:gap-0.5">
      <button
        type="button"
        disabled={i <= 1}
        onClick={() => onChange({ columns: moveColumn(view, column, i - 1) })}
        className="rounded px-1 text-[11px] hover:bg-accent"
      >
        Move {FIELDS[column].label} up
      </button>
      <button
        type="button"
        disabled={i >= visible.length - 1}
        onClick={() => onChange({ columns: moveColumn(view, column, i + 1) })}
        className="rounded px-1 text-[11px] hover:bg-accent"
      >
        Move {FIELDS[column].label} down
      </button>
    </span>
  );
}
