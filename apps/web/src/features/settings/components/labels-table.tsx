import { Badge } from "@clyra/ui/components/badge";
import { Button } from "@clyra/ui/components/button";
import { COLOR_SWATCHES, ColorPicker } from "@clyra/ui/components/color-picker";
import {
  CommandDialog,
  CommandEmpty,
  CommandInput,
  CommandItem,
  CommandList,
} from "@clyra/ui/components/command";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@clyra/ui/components/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@clyra/ui/components/dropdown-menu";
import { Input } from "@clyra/ui/components/input";
import { Kbd } from "@clyra/ui/components/kbd";
import { Label } from "@clyra/ui/components/label";
import { Popover, PopoverContent, PopoverTrigger } from "@clyra/ui/components/popover";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@clyra/ui/components/select";
import { toast } from "@clyra/ui/components/sonner";
import { Switch } from "@clyra/ui/components/switch";
import { cn } from "@clyra/ui/lib/utils";
import {
  Archive,
  ArchiveRestore,
  ArrowDown,
  ArrowDownNarrowWide,
  ArrowDownWideNarrow,
  ArrowUp,
  Check,
  ChevronRight,
  Command as CommandIcon,
  Ellipsis,
  FolderInput,
  Group,
  ListFilter,
  Merge,
  Pencil,
  Search,
  SlidersHorizontal,
  Trash2,
  X,
} from "lucide-react";
import {
  type Dispatch,
  Fragment,
  type KeyboardEvent,
  type SetStateAction,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useShortcut } from "#/shared/lib/shortcuts.ts";

export type LabelRow = {
  id: string;
  name: string;
  color: string;
  description: string | null;
  createdAt: string;
  /** Issue labels: the team it belongs to, null for workspace labels. */
  teamId?: string | null;
  parentId?: string | null;
  isGroup?: boolean;
  /** Archived labels stay on what has them but can't be applied again. */
  archivedAt?: string | null;
};

export type LabelUsageView = { count: number; lastAppliedAt: string | null };

type SortKey = "name" | "description" | "usedIn" | "count" | "lastApplied" | "created";
type Sort = { key: SortKey; dir: 1 | -1 };
type Grouping = "none" | "usedIn";
type Patch = {
  name?: string;
  color?: string;
  description?: string | null;
  parentId?: string | null;
};

const SORT_LABELS: Record<SortKey, string> = {
  name: "Name",
  description: "Description",
  usedIn: "Used in",
  count: "Usage",
  lastApplied: "Last applied",
  created: "Created",
};

const thisYear = new Date().getFullYear();
const short = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" });
const long = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });
/** "Dec 17" this year, "Dec 17, 2025" before; empty when there's no date. */
const fmt = (iso: string | null | undefined) => {
  if (!iso) return "";
  const d = new Date(iso);
  return d.getFullYear() === thisYear ? short.format(d) : long.format(d);
};

const errorText = (e: unknown) => (e instanceof Error ? e.message : "Something went wrong");

export type Creating = { isGroup: boolean } | null;

type Props = {
  /** What a label is counted on: "Issues" or "Projects". */
  countLabel: string;
  labels: LabelRow[];
  usage: Map<string, LabelUsageView>;
  /** Teams for "Used in", grouping and the team filter; leave out for project labels. */
  teams?: { id: string; name: string }[];
  /** Groups are an issue-label feature. */
  groups?: boolean;
  /** The new-label row, opened by the page's "New label"/"New group" buttons. */
  creating: Creating;
  onCreatingChange: (c: Creating) => void;
  canEdit: (label: LabelRow | null) => boolean;
  canDelete: (label: LabelRow) => boolean;
  onCreate: (input: {
    name: string;
    color: string;
    isGroup: boolean;
    description: string | null;
  }) => Promise<unknown>;
  onUpdate: (id: string, patch: Patch) => Promise<unknown>;
  onDelete: (id: string) => Promise<unknown>;
  /** Delete several at once (one transaction). Falls back to onDelete per label. */
  onDeleteMany?: (ids: string[]) => Promise<unknown>;
  /** The actions below are offered only when the page passes them (issue labels do). */
  onArchive?: (ids: string[], archived: boolean) => Promise<unknown>;
  onMerge?: (targetId: string, sourceIds: string[]) => Promise<unknown>;
  onConvertToGroup?: (id: string) => Promise<unknown>;
  onCreateGroup?: (
    group: { name: string; color: string; teamId: string | null },
    labelIds: string[],
  ) => Promise<unknown>;
};

/** What can be done with a set of selected labels, shared by the row menu and the actions menu. */
function abilities(
  chosen: LabelRow[],
  props: Pick<
    Props,
    "groups" | "onMerge" | "onCreateGroup" | "onArchive" | "canEdit" | "canDelete"
  >,
) {
  const scope = (l: LabelRow) => l.teamId ?? null;
  const first = chosen[0];
  const sameScope = !!first && chosen.every((l) => scope(l) === scope(first));
  const noGroups = chosen.every((l) => !l.isGroup);
  const editable = chosen.length > 0 && chosen.every((l) => props.canEdit(l));
  // A team label may only merge into a label of its own team or a workspace label.
  const mergeTargets = chosen.filter(
    (t) => !t.isGroup && !t.archivedAt && chosen.every((x) => !t.teamId || x.teamId === t.teamId),
  );
  return {
    group: !!props.groups && !!props.onCreateGroup && editable && noGroups && sameScope,
    merge: !!props.onMerge && editable && noGroups && chosen.length > 1 && mergeTargets.length > 0,
    mergeTargets,
    archive: !!props.onArchive && editable,
    allArchived: chosen.length > 0 && chosen.every((l) => !!l.archivedAt),
    remove: chosen.length > 0 && chosen.every((l) => props.canDelete(l)),
  };
}

/** A cell that reads as text and turns into an input on click; Enter or blur saves, Esc cancels. */
function InlineText({
  label,
  value,
  placeholder,
  editable,
  strong,
  editSignal = 0,
  onSave,
}: {
  label: string;
  value: string;
  placeholder?: string;
  editable: boolean;
  strong?: boolean;
  /** Bumped to open the editor from elsewhere ("Edit label name…", the E key). */
  editSignal?: number;
  onSave: (value: string) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value);
  // biome-ignore lint/correctness/useExhaustiveDependencies: only a new signal opens the editor
  useEffect(() => {
    if (editSignal > 0 && editable) {
      setDraft(value);
      setEditing(true);
    }
  }, [editSignal]);
  if (!editable)
    return <span className={cn("block truncate", strong && "font-medium")}>{value}</span>;
  if (editing)
    return (
      <input
        aria-label={label}
        value={draft}
        placeholder={placeholder}
        // biome-ignore lint/a11y/noAutofocus: opened by a click on this very cell
        autoFocus
        className="-mx-2 h-8 w-full max-w-64 rounded-md border bg-background px-2 text-[13px] outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => {
          setEditing(false);
          if (draft.trim() !== value) onSave(draft.trim());
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") e.currentTarget.blur();
          else if (e.key === "Escape") {
            e.preventDefault();
            e.stopPropagation();
            setDraft(value);
            setEditing(false);
          }
        }}
      />
    );
  return (
    <button
      type="button"
      aria-label={`Edit ${label.toLowerCase()}: ${value || "empty"}`}
      onClick={() => {
        setDraft(value);
        setEditing(true);
      }}
      className={cn(
        "-mx-2 block h-8 w-full max-w-64 truncate rounded-md border border-transparent px-2 text-left outline-none group-hover/row:border-border focus-visible:ring-2 focus-visible:ring-ring/50",
        strong && "font-medium text-foreground",
        !value && "text-transparent group-hover/row:text-muted-foreground/60",
      )}
    >
      {value || placeholder}
    </button>
  );
}

/** The row "New label" adds at the top: colour, name and description; Enter creates. */
function NewLabelRow({
  isGroup,
  initialColor,
  withUsedIn,
  onDone,
  onCreate,
}: {
  isGroup: boolean;
  initialColor: string;
  withUsedIn: boolean;
  onDone: () => void;
  onCreate: Props["onCreate"];
}) {
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [color, setColor] = useState(initialColor);
  const submit = () => {
    if (!name.trim()) return onDone();
    onCreate({ name: name.trim(), color, isGroup, description: description.trim() || null })
      .then(onDone)
      .catch((e) => toast.error(errorText(e)));
  };
  const keys = (e: KeyboardEvent) => {
    if (e.key === "Enter") {
      e.preventDefault();
      submit();
    } else if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      onDone();
    }
  };
  return (
    <tr className="h-11 bg-subtle/70">
      <td className="rounded-l-lg" />
      <td className="pr-3">
        <div className="flex items-center gap-1.5">
          <ColorPicker value={color} onChange={setColor} label="Label colour" />
          <input
            aria-label={isGroup ? "New group name" : "New label name"}
            placeholder={isGroup ? "Group name" : "Label name"}
            value={name}
            // biome-ignore lint/a11y/noAutofocus: the row opens to be typed into
            autoFocus
            className="ml-2 h-8 w-full max-w-64 rounded-md border bg-background px-2 text-[13px] outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
            onChange={(e) => setName(e.target.value)}
            onKeyDown={keys}
          />
        </div>
      </td>
      <td className="hidden pr-3 pl-2 sm:table-cell">
        <input
          aria-label="New label description"
          placeholder="Add label description…"
          value={description}
          className="h-8 w-full bg-transparent text-[13px] outline-none placeholder:text-muted-foreground/60"
          onChange={(e) => setDescription(e.target.value)}
          onKeyDown={keys}
        />
      </td>
      {withUsedIn && <td className={"hidden md:table-cell"} />}
      <td />
      <td className={"hidden md:table-cell"} />
      <td className={"hidden md:table-cell"} />
      <td className="rounded-r-lg pr-2 text-right">
        <Button size="icon-xs" variant="ghost" aria-label="Save label" onClick={submit}>
          <Check aria-hidden="true" />
        </Button>
      </td>
    </tr>
  );
}

type RowActions = {
  editName: () => void;
  move: (parentId: string | null) => void;
  convert?: () => void;
  archive?: (archived: boolean) => void;
  remove: () => void;
  /** Shown instead of the single-label items when this row is one of several selected. */
  bulk?: {
    count: number;
    group?: () => void;
    merge?: () => void;
    archive?: () => void;
    allArchived: boolean;
    remove?: () => void;
  };
};

/**
 * The row's ⋯ menu. On its own a label offers rename, convert to group, move, archive and delete;
 * when it's part of a multi-selection the menu acts on the whole selection instead.
 */
function RowMenu({
  label,
  editable,
  deletable,
  groupRows,
  showGroups,
  actions,
}: {
  label: LabelRow;
  editable: boolean;
  deletable: boolean;
  groupRows: LabelRow[];
  showGroups: boolean;
  actions: RowActions;
}) {
  const trigger = useRef<HTMLButtonElement>(null);
  const { bulk } = actions;
  if (!bulk && !editable && !deletable) return null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          ref={trigger}
          variant="ghost"
          size="icon-xs"
          aria-label={
            bulk ? `Actions for ${bulk.count} selected labels` : `Actions for ${label.name}`
          }
          className="text-muted-foreground opacity-0 group-hover/row:opacity-100 focus-visible:opacity-100 data-[state=open]:opacity-100"
        >
          <Ellipsis aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        className="w-52"
        // Radix refocuses the trigger with scrolling, which shifts the scrollable table sideways.
        onCloseAutoFocus={(e) => {
          e.preventDefault();
          trigger.current?.focus({ preventScroll: true });
        }}
      >
        {bulk ? (
          <BulkMenuItems bulk={bulk} />
        ) : (
          <LabelMenuItems
            label={label}
            editable={editable}
            deletable={deletable}
            groupRows={groupRows}
            showGroups={showGroups}
            actions={actions}
          />
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

const MENU_ITEM = "gap-2 text-[13px]";

function ArchiveMenuItem({ archived, onSelect }: { archived: boolean; onSelect: () => void }) {
  return (
    <DropdownMenuItem className={MENU_ITEM} onSelect={onSelect}>
      {archived ? <ArchiveRestore aria-hidden="true" /> : <Archive aria-hidden="true" />}
      {archived ? "Unarchive" : "Archive"}
    </DropdownMenuItem>
  );
}

function DeleteMenuItem({ onSelect }: { onSelect: () => void }) {
  return (
    <DropdownMenuItem className={MENU_ITEM} variant="destructive" onSelect={onSelect}>
      <Trash2 aria-hidden="true" />
      Delete…
    </DropdownMenuItem>
  );
}

/** The row menu while the row is one of several selected: it acts on the whole selection. */
function BulkMenuItems({ bulk }: { bulk: NonNullable<RowActions["bulk"]> }) {
  return (
    <>
      {bulk.group && (
        <DropdownMenuItem className={MENU_ITEM} onSelect={bulk.group}>
          <Group aria-hidden="true" />
          Create new group…
        </DropdownMenuItem>
      )}
      {bulk.merge && (
        <DropdownMenuItem className={MENU_ITEM} onSelect={bulk.merge}>
          <Merge aria-hidden="true" />
          Merge labels…
        </DropdownMenuItem>
      )}
      {(bulk.group || bulk.merge) && (bulk.archive || bulk.remove) && <DropdownMenuSeparator />}
      {bulk.archive && <ArchiveMenuItem archived={bulk.allArchived} onSelect={bulk.archive} />}
      {bulk.remove && <DeleteMenuItem onSelect={bulk.remove} />}
    </>
  );
}

type LabelMenuProps = {
  label: LabelRow;
  groupRows: LabelRow[];
  showGroups: boolean;
  actions: RowActions;
};

/** The row menu for the label on its own. */
function LabelMenuItems({
  editable,
  deletable,
  ...props
}: LabelMenuProps & { editable: boolean; deletable: boolean }) {
  const { label, actions } = props;
  return (
    <>
      {editable && <EditMenuItems {...props} />}
      {(editable || deletable) && <DropdownMenuSeparator />}
      {editable && actions.archive && (
        <ArchiveMenuItem
          archived={!!label.archivedAt}
          onSelect={() => actions.archive?.(!label.archivedAt)}
        />
      )}
      {deletable && <DeleteMenuItem onSelect={actions.remove} />}
    </>
  );
}

/** Rename, convert and move: what an editable label offers before archive and delete. */
function EditMenuItems({ label, groupRows, showGroups, actions }: LabelMenuProps) {
  const canConvert = !!actions.convert && !label.isGroup && !label.parentId && !label.archivedAt;
  return (
    <>
      {!label.archivedAt && (
        <DropdownMenuItem className={MENU_ITEM} onSelect={actions.editName}>
          <Pencil aria-hidden="true" />
          Edit {label.isGroup ? "group" : "label"} name…
          <Kbd className="ml-auto">E</Kbd>
        </DropdownMenuItem>
      )}
      {canConvert && (
        <DropdownMenuItem className={MENU_ITEM} onSelect={actions.convert}>
          <Group aria-hidden="true" />
          Convert to label group
        </DropdownMenuItem>
      )}
      {showGroups && !label.isGroup && !label.archivedAt && (
        <MoveToGroupSub label={label} groupRows={groupRows} onMove={actions.move} />
      )}
    </>
  );
}

/** Groups of the label's own scope (its team, or the workspace) to move it into. */
function MoveToGroupSub({
  label,
  groupRows,
  onMove,
}: {
  label: LabelRow;
  groupRows: LabelRow[];
  onMove: (parentId: string | null) => void;
}) {
  const sameScope = groupRows.filter((g) => (g.teamId ?? null) === (label.teamId ?? null));
  return (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger className={MENU_ITEM}>
        <FolderInput aria-hidden="true" />
        Move to group
      </DropdownMenuSubTrigger>
      <DropdownMenuSubContent>
        {sameScope.map((g) => (
          <DropdownMenuItem key={g.id} onSelect={() => onMove(g.id)}>
            {g.name}
            {label.parentId === g.id && <Check className="ml-auto size-3.5" aria-hidden="true" />}
          </DropdownMenuItem>
        ))}
        {sameScope.length === 0 && <DropdownMenuItem disabled>No groups yet</DropdownMenuItem>}
        {label.parentId && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => onMove(null)}>Remove from group</DropdownMenuItem>
          </>
        )}
      </DropdownMenuSubContent>
    </DropdownMenuSub>
  );
}

const toggle = (set: Set<string>, id: string) => {
  const next = new Set(set);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  return next;
};

/**
 * The labels pages' table (issue labels and project labels), laid out like Linear's: a filter
 * row with filter and display options, borderless rows with inline name, colour and description
 * editing, row selection for bulk actions, and groups listed with their labels under them.
 */
export function LabelsTable({
  countLabel,
  labels,
  usage,
  teams,
  groups = false,
  creating,
  onCreatingChange,
  canEdit,
  canDelete,
  onCreate,
  onUpdate,
  onDelete,
  onDeleteMany,
  onArchive,
  onMerge,
  onConvertToGroup,
  onCreateGroup,
}: Props) {
  const [filter, setFilter] = useState("");
  const [showArchived, setShowArchived] = useState(false);
  const [merging, setMerging] = useState<LabelRow[] | null>(null);
  const [newGroupFor, setNewGroupFor] = useState<LabelRow[] | null>(null);
  const [actionsOpen, setActionsOpen] = useState(false);
  const [editRequest, setEditRequest] = useState({ id: "", n: 0 });
  const hovered = useRef<string | null>(null);
  const [sort, setSort] = useState<Sort>({ key: "name", dir: 1 });
  const [grouping, setGrouping] = useState<Grouping>("none");
  const [showTeamLabels, setShowTeamLabels] = useState(true);
  const [usedInFilter, setUsedInFilter] = useState<Set<string>>(new Set());
  const [confirm, setConfirm] = useState<LabelRow[] | null>(null);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [selected, setSelected] = useState<Set<string>>(new Set());

  const teamName = useMemo(() => new Map((teams ?? []).map((t) => [t.id, t.name])), [teams]);
  const scopeKey = (l: LabelRow) => l.teamId ?? "workspace";
  const usedIn = (l: LabelRow) =>
    teams ? (l.teamId ? (teamName.get(l.teamId) ?? "Team") : "Workspace") : "";
  const countOf = (l: LabelRow): number =>
    l.isGroup
      ? labels
          .filter((c) => c.parentId === l.id)
          .reduce((n, c) => n + (usage.get(c.id)?.count ?? 0), 0)
      : (usage.get(l.id)?.count ?? 0);

  // biome-ignore lint/correctness/useExhaustiveDependencies: usedIn and countOf derive from labels, usage and teams
  const sections = useMemo(() => {
    const q = filter.trim().toLowerCase();
    const value = (l: LabelRow): string | number => {
      switch (sort.key) {
        case "name":
          return l.name.toLowerCase();
        case "description":
          return (l.description ?? "").toLowerCase();
        case "usedIn":
          return usedIn(l).toLowerCase();
        case "count":
          return countOf(l);
        case "lastApplied":
          return usage.get(l.id)?.lastAppliedAt ?? "";
        case "created":
          return l.createdAt;
      }
    };
    const cmp = (a: LabelRow, b: LabelRow) => {
      const x = value(a);
      const y = value(b);
      return (x < y ? -1 : x > y ? 1 : 0) * sort.dir;
    };
    const visible = labels.filter(
      (l) =>
        (showArchived || !l.archivedAt) &&
        (showTeamLabels || !l.teamId) &&
        (usedInFilter.size === 0 || usedInFilter.has(scopeKey(l))),
    );
    const matches = (l: LabelRow) => !q || l.name.toLowerCase().includes(q);
    const tree = (pool: LabelRow[]) => {
      const top = pool.filter((l) => !l.parentId || !pool.some((g) => g.id === l.parentId));
      const out: { label: LabelRow; depth: number }[] = [];
      for (const l of top.sort(cmp)) {
        const children = l.isGroup ? pool.filter((c) => c.parentId === l.id).sort(cmp) : [];
        const shown = matches(l) ? children : children.filter(matches);
        if (!matches(l) && shown.length === 0) continue;
        out.push({ label: l, depth: 0 });
        if (!collapsed.has(l.id) || q) for (const c of shown) out.push({ label: c, depth: 1 });
      }
      return out;
    };
    if (grouping === "none" || !teams) return [{ key: "all", title: null, rows: tree(visible) }];
    const keys = [...new Set(visible.map(scopeKey))].sort((a, b) =>
      a === "workspace"
        ? -1
        : b === "workspace"
          ? 1
          : (teamName.get(a) ?? "").localeCompare(teamName.get(b) ?? ""),
    );
    return keys
      .map((k) => ({
        key: k,
        title: k === "workspace" ? "Workspace" : (teamName.get(k) ?? "Team"),
        rows: tree(visible.filter((l) => scopeKey(l) === k)),
      }))
      .filter((s) => s.rows.length);
  }, [
    labels,
    filter,
    sort,
    usage,
    collapsed,
    grouping,
    showTeamLabels,
    showArchived,
    usedInFilter,
    teamName,
  ]);

  const groupRows = labels.filter((l) => l.isGroup);
  const allRows = sections.flatMap((s) => s.rows.map((r) => r.label));
  const selectable = allRows.filter((l) => canDelete(l) || canEdit(l));
  const chosen = labels.filter((l) => selected.has(l.id));
  const colsAfterName = teams ? 5 : 4;
  const newColor = COLOR_SWATCHES[labels.length % COLOR_SWATCHES.length] ?? COLOR_SWATCHES[0];

  const save = (id: string, patch: Patch) => {
    onUpdate(id, patch).catch((e) => toast.error(errorText(e)));
  };
  const can = abilities(chosen, { groups, onMerge, onCreateGroup, onArchive, canEdit, canDelete });
  const clearSelection = () => setSelected(new Set());
  const run = (p: Promise<unknown> | undefined, done?: string) => {
    p?.then(() => done && toast.success(done)).catch((e) => toast.error(errorText(e)));
  };
  const archive = (rows: LabelRow[], archived: boolean) => {
    if (!onArchive || rows.length === 0) return;
    clearSelection();
    const n = rows.length;
    run(
      onArchive(
        rows.map((l) => l.id),
        archived,
      ),
      `${archived ? "Archived" : "Unarchived"} ${n === 1 ? `“${rows[0]?.name}”` : `${n} labels`}`,
    );
  };
  const editName = (id: string) => setEditRequest((r) => ({ id, n: r.n + 1 }));
  const bulkActions = {
    group: can.group ? () => setNewGroupFor(chosen) : undefined,
    merge: can.merge ? () => setMerging(chosen) : undefined,
    archive: can.archive ? () => archive(chosen, !can.allArchived) : undefined,
    remove: can.remove ? () => setConfirm(chosen) : undefined,
  };

  // E renames the label under the pointer (or the focused row), as in Linear.
  useShortcut(
    { id: "labels.edit-name", keys: "e", label: "Edit label name", group: "Labels" },
    () => {
      const id = hovered.current;
      const l = id ? labels.find((x) => x.id === id) : undefined;
      if (l && canEdit(l) && !l.archivedAt) editName(l.id);
    },
  );
  // ⌘K / Ctrl+K opens the actions for the selected labels.
  const openActions = () => setActionsOpen(true);
  useShortcut(
    { id: "labels.actions", keys: "ctrl+k", label: "Actions for selected labels", group: "Labels" },
    openActions,
    chosen.length > 0,
  );
  useShortcut(
    {
      id: "labels.actions-mac",
      keys: "meta+k",
      label: "Actions for selected labels",
      group: "Labels",
    },
    openActions,
    chosen.length > 0,
  );
  return (
    <div className="-mx-3 flex flex-col">
      <div className="mb-1 flex h-10 items-center gap-2 px-3">
        <Search className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        <input
          type="search"
          aria-label="Filter labels by name"
          placeholder="Filter by name…"
          value={filter}
          className="h-8 min-w-0 flex-1 bg-transparent text-[13px] outline-none placeholder:text-muted-foreground"
          onChange={(e) => setFilter(e.target.value)}
        />
        {teams && <UsedInFilter teams={teams} value={usedInFilter} onChange={setUsedInFilter} />}
        <DisplayOptions
          countLabel={countLabel}
          withTeams={!!teams}
          withArchived={!!onArchive}
          grouping={grouping}
          onGroupingChange={setGrouping}
          sort={sort}
          onSortChange={setSort}
          showArchived={showArchived}
          onShowArchivedChange={setShowArchived}
          showTeamLabels={showTeamLabels}
          onShowTeamLabelsChange={setShowTeamLabels}
        />
      </div>

      <div className="overflow-x-auto">
        <table className="w-full border-separate border-spacing-0 text-[13px]">
          <LabelsTableHead
            countLabel={countLabel}
            withTeams={!!teams}
            sort={sort}
            onSortChange={setSort}
            selectable={selectable}
            selected={selected}
            onSelectedChange={setSelected}
          />
          <tbody>
            {creating && (
              <NewLabelRow
                key={creating.isGroup ? "group" : "label"}
                isGroup={creating.isGroup}
                initialColor={newColor}
                withUsedIn={!!teams}
                onDone={() => onCreatingChange(null)}
                onCreate={onCreate}
              />
            )}
            {sections.map((section) => (
              <Fragment key={section.key}>
                {section.title && (
                  <tr>
                    <th
                      scope="rowgroup"
                      colSpan={colsAfterName + 3}
                      className="px-3 pt-4 pb-1 text-left text-[12px] font-medium text-muted-foreground"
                    >
                      {section.title}
                    </th>
                  </tr>
                )}
                {section.rows.map(({ label: l, depth }) => {
                  const editable = canEdit(l);
                  const deletable = canDelete(l);
                  const u = usage.get(l.id);
                  const isSelected = selected.has(l.id);
                  return (
                    <tr
                      key={l.id}
                      onMouseEnter={() => {
                        hovered.current = l.id;
                      }}
                      onMouseLeave={() => {
                        if (hovered.current === l.id) hovered.current = null;
                      }}
                      onFocus={() => {
                        hovered.current = l.id;
                      }}
                      className={cn(
                        "group/row h-11 [&>td:first-child]:rounded-l-lg [&>td:last-child]:rounded-r-lg hover:[&>td]:bg-subtle/60",
                        "has-[[data-state=open]]:[&>td]:bg-subtle/70",
                        isSelected && "[&>td]:bg-primary/10 hover:[&>td]:bg-primary/15",
                      )}
                    >
                      <td className="w-10 pr-2 pl-3 align-middle">
                        {(editable || deletable) && (
                          <input
                            type="checkbox"
                            aria-label={`Select ${l.name}`}
                            checked={isSelected}
                            onChange={() => setSelected((s) => toggle(s, l.id))}
                            className={cn(
                              "block size-3.5 accent-primary",
                              !isSelected &&
                                selected.size === 0 &&
                                "opacity-0 group-hover/row:opacity-100 focus-visible:opacity-100",
                            )}
                          />
                        )}
                      </td>
                      <td className="pr-3">
                        <div className={cn("flex min-w-0 items-center gap-1.5", depth && "pl-6")}>
                          {l.isGroup && (
                            <button
                              type="button"
                              aria-label={`${collapsed.has(l.id) ? "Expand" : "Collapse"} ${l.name}`}
                              aria-expanded={!collapsed.has(l.id)}
                              className="rounded p-0.5 text-muted-foreground hover:text-foreground"
                              onClick={() => setCollapsed((s) => toggle(s, l.id))}
                            >
                              <ChevronRight
                                className={cn(
                                  "size-3.5 transition-transform",
                                  !collapsed.has(l.id) && "rotate-90",
                                )}
                                aria-hidden="true"
                              />
                            </button>
                          )}
                          {editable ? (
                            <ColorPicker
                              value={l.color}
                              label={`Colour of ${l.name}`}
                              onChange={(color) => save(l.id, { color })}
                            />
                          ) : (
                            <span className="flex size-6 shrink-0 items-center justify-center">
                              <span
                                aria-hidden="true"
                                className="size-2.5 rounded-full"
                                style={{ backgroundColor: l.color }}
                              />
                            </span>
                          )}
                          <div
                            className={cn(
                              "flex min-w-0 flex-1 items-center gap-2 pl-2",
                              l.archivedAt && "opacity-60",
                            )}
                          >
                            <div className="min-w-0 flex-1">
                              <InlineText
                                label="Label name"
                                value={l.name}
                                editable={editable && !l.archivedAt}
                                strong
                                editSignal={editRequest.id === l.id ? editRequest.n : 0}
                                onSave={(name) => name && save(l.id, { name })}
                              />
                            </div>
                            {l.archivedAt && (
                              <Badge variant="outline" className="shrink-0 text-[11px] font-normal">
                                Archived
                              </Badge>
                            )}
                          </div>
                        </div>
                      </td>
                      <td className="hidden max-w-72 pr-3 pl-2 text-muted-foreground sm:table-cell">
                        <InlineText
                          label="Label description"
                          value={l.description ?? ""}
                          placeholder="Add label description…"
                          editable={editable}
                          onSave={(d) => save(l.id, { description: d || null })}
                        />
                      </td>
                      {teams && (
                        <td className="hidden pr-3 text-muted-foreground md:table-cell">
                          {usedIn(l)}
                        </td>
                      )}
                      <td className="pr-3 text-muted-foreground tabular-nums">{countOf(l)}</td>
                      <td className="hidden pr-3 text-muted-foreground md:table-cell">
                        {fmt(u?.lastAppliedAt)}
                      </td>
                      <td className="hidden pr-3 text-muted-foreground md:table-cell">
                        {fmt(l.createdAt)}
                      </td>
                      <td className="pr-2 text-right">
                        <RowMenu
                          label={l}
                          editable={editable}
                          deletable={deletable}
                          groupRows={groupRows.filter((g) => !g.archivedAt)}
                          showGroups={groups}
                          actions={{
                            editName: () => editName(l.id),
                            move: (parentId) => save(l.id, { parentId }),
                            convert: onConvertToGroup
                              ? () =>
                                  run(onConvertToGroup(l.id), `“${l.name}” is now a label group`)
                              : undefined,
                            archive: onArchive ? (a) => archive([l], a) : undefined,
                            remove: () => setConfirm([l]),
                            bulk:
                              isSelected && chosen.length > 1
                                ? {
                                    count: chosen.length,
                                    allArchived: can.allArchived,
                                    ...bulkActions,
                                  }
                                : undefined,
                          }}
                        />
                      </td>
                    </tr>
                  );
                })}
              </Fragment>
            ))}
            {allRows.length === 0 && !creating && (
              <EmptyRow colSpan={colsAfterName + 3} filter={filter} />
            )}
          </tbody>
        </table>
      </div>

      <DeleteLabelsDialog
        rows={confirm}
        countOf={countOf}
        countLabel={countLabel}
        onClose={() => setConfirm(null)}
        onDelete={(targets) => {
          setConfirm(null);
          clearSelection();
          if (onDeleteMany && targets.length > 1) run(onDeleteMany(targets.map((t) => t.id)));
          else for (const t of targets) run(onDelete(t.id));
        }}
      />

      <SelectionBar count={chosen.length} onActions={openActions} onClear={clearSelection} />

      <LabelActionsDialog
        open={actionsOpen}
        onOpenChange={setActionsOpen}
        chosen={chosen}
        canEdit={canEdit}
        onEditName={editName}
        actions={bulkActions}
        allArchived={can.allArchived}
      />

      <MergeDialog
        rows={merging}
        targets={
          merging
            ? abilities(merging, { groups, onMerge, onCreateGroup, onArchive, canEdit, canDelete })
                .mergeTargets
            : []
        }
        countOf={countOf}
        countLabel={countLabel}
        onClose={() => setMerging(null)}
        onMerge={(target, sources) => {
          setMerging(null);
          clearSelection();
          run(
            onMerge?.(
              target.id,
              sources.map((x) => x.id),
            ),
            `Merged ${sources.length} ${sources.length === 1 ? "label" : "labels"} into “${target.name}”`,
          );
        }}
      />

      <NewGroupDialog
        rows={newGroupFor}
        initialColor={newColor}
        onClose={() => setNewGroupFor(null)}
        onCreate={(name, color) => {
          const rows = newGroupFor ?? [];
          setNewGroupFor(null);
          clearSelection();
          run(
            onCreateGroup?.(
              { name, color, teamId: rows[0]?.teamId ?? null },
              rows.map((l) => l.id),
            ),
            `Created group “${name}”`,
          );
        }}
      />
    </div>
  );
}

/** The "Used in" filter: workspace labels and each team's. */
function UsedInFilter({
  teams,
  value,
  onChange,
}: {
  teams: { id: string; name: string }[];
  value: Set<string>;
  onChange: Dispatch<SetStateAction<Set<string>>>;
}) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="Filter"
          className={cn(
            "rounded-full border text-muted-foreground",
            value.size > 0 && "border-primary text-primary",
          )}
        >
          <ListFilter className="size-4" aria-hidden="true" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-56 p-2">
        <p className="px-2 pb-1 text-[12px] text-muted-foreground">Used in</p>
        {[{ id: "workspace", name: "Workspace" }, ...teams].map((t) => {
          const on = value.has(t.id);
          return (
            <button
              key={t.id}
              type="button"
              role="menuitemcheckbox"
              aria-checked={on}
              className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-[13px] hover:bg-accent"
              onClick={() => onChange((s) => toggle(s, t.id))}
            >
              <span className="flex-1 truncate">{t.name}</span>
              {on && <Check className="size-3.5" aria-hidden="true" />}
            </button>
          );
        })}
        {value.size > 0 && (
          <Button
            variant="ghost"
            size="xs"
            className="mt-1 w-full"
            onClick={() => onChange(new Set())}
          >
            Clear filter
          </Button>
        )}
      </PopoverContent>
    </Popover>
  );
}

/** Grouping, ordering and which labels show (archived, team labels). */
function DisplayOptions({
  countLabel,
  withTeams,
  withArchived,
  grouping,
  onGroupingChange,
  sort,
  onSortChange,
  showArchived,
  onShowArchivedChange,
  showTeamLabels,
  onShowTeamLabelsChange,
}: {
  countLabel: string;
  withTeams: boolean;
  withArchived: boolean;
  grouping: Grouping;
  onGroupingChange: (g: Grouping) => void;
  sort: Sort;
  onSortChange: Dispatch<SetStateAction<Sort>>;
  showArchived: boolean;
  onShowArchivedChange: (on: boolean) => void;
  showTeamLabels: boolean;
  onShowTeamLabelsChange: (on: boolean) => void;
}) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="Display options"
          className="rounded-full border text-muted-foreground"
        >
          <SlidersHorizontal className="size-4" aria-hidden="true" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="flex w-80 flex-col gap-3 p-3 text-[13px]">
        {withTeams && (
          <div className="flex items-center justify-between gap-3">
            <span className="text-muted-foreground">Grouping</span>
            <Select value={grouping} onValueChange={(v) => onGroupingChange(v as Grouping)}>
              <SelectTrigger aria-label="Grouping" size="sm" className="w-40 text-[13px]">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="none">No grouping</SelectItem>
                <SelectItem value="usedIn">Used in</SelectItem>
              </SelectContent>
            </Select>
          </div>
        )}
        <div className="flex items-center justify-between gap-3">
          <span className="text-muted-foreground">Ordering</span>
          <div className="flex items-center gap-1">
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={sort.dir === 1 ? "Ascending" : "Descending"}
              onClick={() => onSortChange((s) => ({ ...s, dir: s.dir === 1 ? -1 : 1 }))}
            >
              {sort.dir === 1 ? (
                <ArrowDownNarrowWide className="size-4" aria-hidden="true" />
              ) : (
                <ArrowDownWideNarrow className="size-4" aria-hidden="true" />
              )}
            </Button>
            <Select
              value={sort.key}
              onValueChange={(v) => onSortChange((s) => ({ ...s, key: v as SortKey }))}
            >
              <SelectTrigger aria-label="Ordering" size="sm" className="w-40 text-[13px]">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {(Object.keys(SORT_LABELS) as SortKey[])
                  .filter((k) => withTeams || k !== "usedIn")
                  .map((k) => (
                    <SelectItem key={k} value={k}>
                      {k === "count" ? countLabel : SORT_LABELS[k]}
                    </SelectItem>
                  ))}
              </SelectContent>
            </Select>
          </div>
        </div>
        {withArchived && (
          <div className="flex items-center justify-between gap-3">
            <Label htmlFor="labels-show-archived" className="font-normal text-muted-foreground">
              Show archived labels
            </Label>
            <Switch
              id="labels-show-archived"
              checked={showArchived}
              onCheckedChange={onShowArchivedChange}
            />
          </div>
        )}
        {withTeams && (
          <div className="flex items-center justify-between gap-3">
            <Label htmlFor="labels-show-team" className="font-normal text-muted-foreground">
              Show team labels
            </Label>
            <Switch
              id="labels-show-team"
              checked={showTeamLabels}
              onCheckedChange={onShowTeamLabelsChange}
            />
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}

/** Column headers that sort on click, after a checkbox that selects every selectable row. */
function LabelsTableHead({
  countLabel,
  withTeams,
  sort,
  onSortChange,
  selectable,
  selected,
  onSelectedChange,
}: {
  countLabel: string;
  withTeams: boolean;
  sort: Sort;
  onSortChange: Dispatch<SetStateAction<Sort>>;
  selectable: LabelRow[];
  selected: Set<string>;
  onSelectedChange: (selected: Set<string>) => void;
}) {
  const onSort = (k: SortKey) =>
    onSortChange((s) => (s.key === k ? { key: k, dir: s.dir === 1 ? -1 : 1 } : { key: k, dir: 1 }));

  const header = (k: SortKey, label: string, className?: string) => {
    const active = sort.key === k;
    const Icon = sort.dir === 1 ? ArrowDown : ArrowUp;
    return (
      <th
        scope="col"
        aria-sort={active ? (sort.dir === 1 ? "ascending" : "descending") : "none"}
        className={cn("py-2 pr-3 text-left font-normal", className)}
      >
        <button
          type="button"
          onClick={() => onSort(k)}
          className="inline-flex items-center gap-1 rounded outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50"
        >
          {label}
          {active && <Icon className="size-3" aria-hidden="true" />}
        </button>
      </th>
    );
  };

  return (
    <thead className="text-[12px] text-muted-foreground">
      <tr>
        <th scope="col" className="w-10 py-2 pr-2 pl-3 align-middle">
          {selectable.length > 0 && (
            <input
              type="checkbox"
              aria-label="Select all labels"
              className={cn(
                "block size-3.5 accent-primary",
                selected.size === 0 && "opacity-0 hover:opacity-100 focus-visible:opacity-100",
              )}
              checked={selected.size > 0 && selected.size === selectable.length}
              onChange={(e) =>
                onSelectedChange(
                  e.target.checked ? new Set(selectable.map((l) => l.id)) : new Set(),
                )
              }
            />
          )}
        </th>
        {header("name", "Name", "w-[30%]")}
        {header("description", "Description", "hidden sm:table-cell pl-2")}
        {withTeams && header("usedIn", "Used in", "hidden md:table-cell")}
        {header("count", countLabel)}
        {header("lastApplied", "Last applied", "hidden md:table-cell")}
        {header("created", "Created", "hidden md:table-cell")}
        <th scope="col" className="w-10">
          <span className="sr-only">Actions</span>
        </th>
      </tr>
    </thead>
  );
}

function EmptyRow({ colSpan, filter }: { colSpan: number; filter: string }) {
  return (
    <tr>
      <td colSpan={colSpan} className="py-10 text-center text-muted-foreground">
        {filter ? `No labels match “${filter}”.` : "No labels yet."}
      </td>
    </tr>
  );
}

/** Confirms deleting one or more labels, saying what they come off. */
function DeleteLabelsDialog({
  rows,
  countOf,
  countLabel,
  onClose,
  onDelete,
}: {
  rows: LabelRow[] | null;
  countOf: (l: LabelRow) => number;
  countLabel: string;
  onClose: () => void;
  onDelete: (rows: LabelRow[]) => void;
}) {
  return (
    <Dialog open={!!rows} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {rows?.length === 1
              ? `Delete “${rows[0]?.name}”?`
              : `Delete ${rows?.length ?? 0} labels?`}
          </DialogTitle>
          <DialogDescription>
            {(() => {
              if (!rows) return null;
              const used = rows.reduce((n, l) => n + (l.isGroup ? 0 : countOf(l)), 0);
              const groupNote = rows.some((l) => l.isGroup)
                ? "Labels in a deleted group stay, without a group. "
                : "";
              const one = rows.length === 1;
              const useNote =
                used > 0
                  ? `${one ? "It's" : "They're"} on ${used} ${countLabel.toLowerCase()} and ${one ? "comes" : "come"} off all of them. `
                  : one && !rows[0]?.isGroup
                    ? "It isn't used anywhere. "
                    : "";
              return `${groupNote}${useNote}This can't be undone.`;
            })()}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="destructive" onClick={() => onDelete(rows ?? [])}>
            Delete
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** The floating bar while labels are selected. */
function SelectionBar({
  count,
  onActions,
  onClear,
}: {
  count: number;
  onActions: () => void;
  onClear: () => void;
}) {
  if (count === 0) return null;
  return (
    <div
      role="toolbar"
      aria-label="Selected labels"
      className="fixed bottom-6 left-1/2 z-40 flex h-11 -translate-x-1/2 items-center gap-1 rounded-xl border bg-popover py-1 pr-1 pl-4 text-[13px] text-popover-foreground shadow-lg"
    >
      <span className="pr-2 font-medium tabular-nums">{count} selected</span>
      <Button variant="secondary" size="sm" className="gap-1.5" onClick={onActions}>
        <CommandIcon className="size-3.5" aria-hidden="true" />
        Actions
      </Button>
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label="Clear selection"
        className="text-muted-foreground"
        onClick={onClear}
      >
        <X aria-hidden="true" />
      </Button>
    </div>
  );
}

type BulkActions = {
  group?: () => void;
  merge?: () => void;
  archive?: () => void;
  remove?: () => void;
};

/** ⌘K for the selected labels: the bulk actions they allow, plus rename for a single label. */
function LabelActionsDialog({
  open,
  onOpenChange,
  chosen,
  canEdit,
  onEditName,
  actions,
  allArchived,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  chosen: LabelRow[];
  canEdit: (label: LabelRow) => boolean;
  onEditName: (id: string) => void;
  actions: BulkActions;
  allArchived: boolean;
}) {
  return (
    <CommandDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Label actions"
      description={`Actions for ${chosen.length} selected labels`}
      showCloseButton={false}
      className="top-[20%] translate-y-0 sm:max-w-xl"
    >
      <div className="flex px-3 pt-3">
        <span className="rounded-md bg-subtle px-2 py-0.5 text-[12px] font-medium">
          {chosen.length} {chosen.length === 1 ? "label" : "labels"}
        </span>
      </div>
      <CommandInput placeholder="Type a command or search…" />
      <CommandList>
        <CommandEmpty>No matching actions.</CommandEmpty>
        {chosen.length === 1 && chosen[0] && canEdit(chosen[0]) && !chosen[0].archivedAt && (
          <CommandItem
            onSelect={() => {
              onOpenChange(false);
              const id = chosen[0]?.id;
              if (id) onEditName(id);
            }}
          >
            <Pencil aria-hidden="true" />
            Edit label name…
          </CommandItem>
        )}
        {actions.group && (
          <CommandItem
            onSelect={() => {
              onOpenChange(false);
              actions.group?.();
            }}
          >
            <Group aria-hidden="true" />
            Create new group…
          </CommandItem>
        )}
        {actions.merge && (
          <CommandItem
            onSelect={() => {
              onOpenChange(false);
              actions.merge?.();
            }}
          >
            <Merge aria-hidden="true" />
            Merge labels…
          </CommandItem>
        )}
        {actions.archive && (
          <CommandItem
            onSelect={() => {
              onOpenChange(false);
              actions.archive?.();
            }}
          >
            {allArchived ? <ArchiveRestore aria-hidden="true" /> : <Archive aria-hidden="true" />}
            {allArchived ? "Unarchive labels" : "Archive labels"}
          </CommandItem>
        )}
        {actions.remove && (
          <CommandItem
            className="text-destructive data-[selected=true]:text-destructive"
            onSelect={() => {
              onOpenChange(false);
              actions.remove?.();
            }}
          >
            <Trash2 aria-hidden="true" className="text-destructive" />
            Delete labels…
          </CommandItem>
        )}
      </CommandList>
    </CommandDialog>
  );
}

/**
 * Merge: pick which selected label survives. Issues with the others get it instead (once each),
 * then the others are deleted. Only valid survivors are offered (not archived, and a team label
 * only when every other label belongs to the same team).
 */
function MergeDialog({
  rows,
  targets,
  countOf,
  countLabel,
  onClose,
  onMerge,
}: {
  rows: LabelRow[] | null;
  targets: LabelRow[];
  countOf: (l: LabelRow) => number;
  countLabel: string;
  onClose: () => void;
  onMerge: (target: LabelRow, sources: LabelRow[]) => void;
}) {
  const best = [...targets].sort((a, b) => countOf(b) - countOf(a))[0];
  const [targetId, setTargetId] = useState<string | null>(null);
  const target = targets.find((t) => t.id === targetId) ?? best;
  const sources = (rows ?? []).filter((r) => r.id !== target?.id);
  const moved = sources.reduce((n, x) => n + countOf(x), 0);
  return (
    <Dialog
      open={!!rows}
      onOpenChange={(o) => {
        if (!o) {
          setTargetId(null);
          onClose();
        }
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Merge {rows?.length ?? 0} labels</DialogTitle>
          <DialogDescription>
            Choose the label to keep. {countLabel} with the others get it instead, and the others
            are deleted. This can't be undone.
          </DialogDescription>
        </DialogHeader>
        <fieldset className="flex flex-col gap-1">
          <legend className="sr-only">Label to keep</legend>
          {(rows ?? []).map((l) => {
            const ok = targets.some((t) => t.id === l.id);
            const on = target?.id === l.id;
            return (
              <label
                key={l.id}
                className={cn(
                  "flex cursor-pointer items-center gap-2.5 rounded-lg border px-3 py-2 text-[13px] has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring/50",
                  on ? "border-primary bg-primary/5" : "hover:bg-accent/50",
                  !ok && "cursor-not-allowed opacity-50",
                )}
              >
                <input
                  type="radio"
                  name="merge-target"
                  className="sr-only"
                  checked={on}
                  disabled={!ok}
                  onChange={() => setTargetId(l.id)}
                />
                <span
                  aria-hidden="true"
                  className="size-2.5 shrink-0 rounded-full"
                  style={{ backgroundColor: l.color }}
                />
                <span className="flex-1 truncate font-medium">{l.name}</span>
                <span className="text-[12px] text-muted-foreground tabular-nums">
                  {ok
                    ? `${countOf(l)} ${countLabel.toLowerCase()}`
                    : l.archivedAt
                      ? "Archived"
                      : "Other team's labels can't merge into it"}
                </span>
                {on && <Check className="size-3.5 text-primary" aria-hidden="true" />}
              </label>
            );
          })}
        </fieldset>
        {target && (
          <p className="text-[13px] text-muted-foreground">
            {moved > 0
              ? `Up to ${moved} ${countLabel.toLowerCase()} move to “${target.name}”.`
              : `None of the other labels are in use.`}
          </p>
        )}
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button disabled={!target} onClick={() => target && onMerge(target, sources)}>
            Merge into {target ? `“${target.name}”` : "…"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Name (and colour) a new group for the selected labels, which then move into it. */
function NewGroupDialog({
  rows,
  initialColor,
  onClose,
  onCreate,
}: {
  rows: LabelRow[] | null;
  initialColor: string;
  onClose: () => void;
  onCreate: (name: string, color: string) => void;
}) {
  const [name, setName] = useState("");
  const [color, setColor] = useState(initialColor);
  const close = () => {
    setName("");
    onClose();
  };
  const submit = () => {
    if (!name.trim()) return;
    onCreate(name.trim(), color);
    setName("");
  };
  return (
    <Dialog open={!!rows} onOpenChange={(o) => !o && close()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>New label group</DialogTitle>
          <DialogDescription>
            {rows?.length === 1
              ? `“${rows[0]?.name}” moves into the new group.`
              : `The ${rows?.length ?? 0} selected labels move into the new group.`}{" "}
            An issue can have only one label from a group.
          </DialogDescription>
        </DialogHeader>
        <form
          className="flex items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <ColorPicker value={color} onChange={setColor} label="Group colour" />
          <Input
            aria-label="Group name"
            placeholder="Group name"
            value={name}
            maxLength={48}
            autoFocus
            onChange={(e) => setName(e.target.value)}
          />
        </form>
        <DialogFooter>
          <Button variant="ghost" onClick={close}>
            Cancel
          </Button>
          <Button disabled={!name.trim()} onClick={submit}>
            Create group
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
