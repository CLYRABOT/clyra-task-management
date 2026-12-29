/** The SLA rules list of Settings → SLAs: read-only cards, the editor, and drag to reorder. */
import {
  describeSlaAction,
  type IssueViewFilter,
  PRIORITIES,
  SLA_DURATION_KEYS,
  SLA_DURATIONS,
  SLA_RULE_FIELDS,
  SLA_START_LABELS,
  SLA_STARTS,
  type SlaAction,
  type SlaDuration,
  type SlaRule,
  type SlaRuleField,
  type SlaStart,
  type ViewSetCondition,
} from "@clyra/domain";
import { Button } from "@clyra/ui/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@clyra/ui/components/dropdown-menu";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@clyra/ui/components/select";
import { cn } from "@clyra/ui/lib/utils";
import { CircleX, Ellipsis, Flame, GripVertical, Pencil, Plus, Trash2, X } from "lucide-react";
import { type ReactNode, useMemo, useState } from "react";
import {
  OptionPicker,
  ProjectIcon,
  TeamIcon,
  useLabels,
  useProjects,
  useTeams,
} from "#/features/issues/index.ts";
import { PriorityIcon, WorkflowStateIcon } from "#/shared/components/status-icon.tsx";
import { STATE_TYPE_NAMES } from "#/shared/constants/workflow-states.ts";
import { useCurrentWorkspace } from "#/shared/lib/use-workspace.ts";

type Condition = ViewSetCondition<SlaRuleField>;

const FIELD_LABELS: Record<SlaRuleField, string> = {
  priority: "Priority",
  label: "Label",
  team: "Team",
  statusType: "Status",
  project: "Project",
};

/** Status types an open issue can have: closed issues never carry an SLA. */
const STATUS_TYPES = (["triage", "backlog", "unstarted", "started"] as const).map((value) => ({
  value,
  label: STATE_TYPE_NAMES[value],
}));

type ValueInfo = { value: string; label: string; icon: ReactNode };

/** Every value a rule condition can name, per field, with its label and icon. */
function useConditionValues(): Record<SlaRuleField, ValueInfo[]> {
  const workspace = useCurrentWorkspace();
  const labels = useLabels(workspace.id);
  const teams = useTeams(workspace.id);
  const projects = useProjects(workspace.id);
  return useMemo(
    () => ({
      priority: PRIORITIES.map((p) => ({
        value: String(p.value),
        label: p.label,
        icon: <PriorityIcon level={p.value} className="text-muted-foreground" />,
      })),
      label: labels
        .filter((l) => !l.isGroup && !l.archivedAt)
        .map((l) => ({
          value: l.id,
          label: l.name,
          icon: (
            <span
              className="size-2 rounded-full"
              style={{ backgroundColor: l.color }}
              aria-hidden="true"
            />
          ),
        })),
      team: teams.map((t) => ({ value: t.id, label: t.name, icon: <TeamIcon team={t} /> })),
      statusType: STATUS_TYPES.map((s) => ({
        value: s.value,
        label: s.label,
        icon: (
          <WorkflowStateIcon
            type={s.value}
            color="currentColor"
            className="size-3.5 text-muted-foreground"
          />
        ),
      })),
      project: projects.map((p) => ({
        value: p.id,
        label: p.name,
        icon: <ProjectIcon project={p} />,
      })),
    }),
    [labels, teams, projects],
  );
}

const conditionsOf = (rule: Pick<SlaRule, "when">) =>
  rule.when.children.filter((c): c is Condition => c.kind === "set");

const filterOf = (conditions: Condition[]): IssueViewFilter => ({
  kind: "group",
  combinator: "and",
  children: conditions,
});

/** "Priority | is | Urgent": one condition as a segmented chip; editable when given handlers. */
function ConditionChip({
  condition,
  values,
  onChange,
  onRemove,
}: {
  condition: Condition;
  values: ValueInfo[];
  onChange?: (next: Condition) => void;
  onRemove?: () => void;
}) {
  const chosen = condition.values
    .map((v) => values.find((x) => x.value === v))
    .filter((v): v is ValueInfo => Boolean(v));
  const shown =
    chosen.length === 0 ? (
      <span className="text-muted-foreground">Any</span>
    ) : chosen.length === 1 ? (
      <>
        {chosen[0]?.icon}
        {chosen[0]?.label}
      </>
    ) : (
      <>
        {chosen[0]?.icon}
        {chosen.length} {FIELD_LABELS[condition.field].toLowerCase()}s
      </>
    );
  const segment = "flex h-full items-center gap-1.5 px-2";
  const fieldName = FIELD_LABELS[condition.field];
  return (
    <span className="inline-flex h-7 items-stretch divide-x overflow-hidden rounded-md border bg-subtle/60 text-[13px]">
      <span className={cn(segment, "font-medium")}>{fieldName}</span>
      {onChange ? (
        <button
          type="button"
          className={cn(segment, "text-muted-foreground hover:bg-accent/60")}
          aria-label={`${fieldName}: switch between is and is not`}
          onClick={() => onChange({ ...condition, op: condition.op === "is" ? "isNot" : "is" })}
        >
          {condition.op === "is" ? "is" : "is not"}
        </button>
      ) : (
        <span className={cn(segment, "text-muted-foreground")}>
          {condition.op === "is" ? "is" : "is not"}
        </span>
      )}
      {onChange ? (
        <OptionPicker
          label={`${fieldName} values`}
          placeholder={`${fieldName}…`}
          multiple
          options={values.map((v) => ({ value: v.value, label: v.label, icon: v.icon }))}
          selected={condition.values}
          onSelect={(v) =>
            onChange({
              ...condition,
              values: condition.values.includes(v)
                ? condition.values.filter((x) => x !== v)
                : [...condition.values, v],
            })
          }
        >
          <button type="button" className={cn(segment, "hover:bg-accent/60")}>
            {shown}
          </button>
        </OptionPicker>
      ) : (
        <span className={segment}>{shown}</span>
      )}
      {onRemove && (
        <button
          type="button"
          className={cn(segment, "px-1.5 text-muted-foreground hover:bg-accent/60")}
          aria-label={`Remove ${fieldName} condition`}
          onClick={onRemove}
        >
          <X className="size-3.5" aria-hidden="true" />
        </button>
      )}
    </span>
  );
}

function ThenLine({ rule }: { rule: Pick<SlaRule, "action" | "duration" | "start"> }) {
  const Icon = rule.action === "add" ? Flame : CircleX;
  return (
    <span className="flex items-center gap-2 text-[13px] font-medium">
      <Icon className="size-4 text-muted-foreground" aria-hidden="true" />
      {describeSlaAction(rule)}
    </span>
  );
}

const rowLabel = "w-12 shrink-0 pt-1 text-[13px] text-muted-foreground";

/** A saved rule as the list shows it. */
export function SlaRuleCard({
  rule,
  editable,
  onEdit,
  onDelete,
  dragHandle,
}: {
  rule: SlaRule;
  editable: boolean;
  onEdit: () => void;
  onDelete: () => void;
  dragHandle?: ReactNode;
}) {
  const values = useConditionValues();
  return (
    <div className="group/rule relative flex gap-1 rounded-lg border bg-card px-4 py-3">
      {dragHandle}
      <div className="flex min-w-0 flex-1 flex-col gap-3">
        <div className="flex items-start gap-3">
          <span className={rowLabel}>When</span>
          <div className="flex flex-wrap gap-1.5">
            {conditionsOf(rule).map((c, i) => (
              <ConditionChip
                // biome-ignore lint/suspicious/noArrayIndexKey: conditions have no id; order is stable
                key={i}
                condition={c}
                values={values[c.field]}
              />
            ))}
          </div>
        </div>
        <div className="flex items-center gap-3">
          <span className={cn(rowLabel, "pt-0")}>Then</span>
          <ThenLine rule={rule} />
        </div>
      </div>
      {editable && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="icon-xs"
              aria-label="Rule options"
              className="text-muted-foreground opacity-0 group-hover/rule:opacity-100 focus-visible:opacity-100 data-[state=open]:opacity-100"
            >
              <Ellipsis aria-hidden="true" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-36">
            <DropdownMenuItem className="gap-2 text-[13px]" onSelect={onEdit}>
              <Pencil aria-hidden="true" /> Edit rule
            </DropdownMenuItem>
            <DropdownMenuItem
              className="gap-2 text-[13px]"
              variant="destructive"
              onSelect={onDelete}
            >
              <Trash2 aria-hidden="true" /> Delete rule
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </div>
  );
}

/** The add / edit form: conditions as chips, then the action, duration and start. */
export function SlaRuleEditor({
  initial,
  busy,
  onCancel,
  onSave,
}: {
  initial: SlaRule;
  busy: boolean;
  onCancel: () => void;
  onSave: (rule: SlaRule) => void;
}) {
  const values = useConditionValues();
  const [conditions, setConditions] = useState<Condition[]>(conditionsOf(initial));
  const [action, setAction] = useState<SlaAction>(initial.action);
  const [duration, setDuration] = useState<SlaDuration>(initial.duration);
  const [start, setStart] = useState<SlaStart>(initial.start);

  // "+" lists every value grouped by field: picking one adds it to that field's condition.
  const addOptions = SLA_RULE_FIELDS.flatMap((field) =>
    values[field].map((v) => ({
      value: `${field}:${v.value}`,
      label: v.label,
      icon: v.icon,
      group: FIELD_LABELS[field],
      keywords: [FIELD_LABELS[field]],
    })),
  );
  const add = (key: string) => {
    const at = key.indexOf(":");
    const field = key.slice(0, at) as SlaRuleField;
    const value = key.slice(at + 1);
    setConditions((list) => {
      const i = list.findIndex((c) => c.field === field && c.op === "is");
      if (i < 0) return [...list, { kind: "set", field, op: "is", values: [value] }];
      const c = list[i] as Condition;
      if (c.values.includes(value)) return list;
      return list.map((x, j) => (j === i ? { ...c, values: [...c.values, value] } : x));
    });
  };
  const usable = conditions.filter((c) => c.values.length > 0);
  const valid = usable.length > 0;

  return (
    <form
      className="flex flex-col gap-3 rounded-lg border bg-card px-4 py-3 shadow-sm"
      aria-label="SLA rule"
      onSubmit={(e) => {
        e.preventDefault();
        if (valid) onSave({ ...initial, when: filterOf(usable), action, duration, start });
      }}
    >
      <div className="flex items-start gap-3">
        <span className={rowLabel}>When</span>
        <div className="flex flex-wrap items-center gap-1.5">
          {conditions.map((c, i) => (
            <ConditionChip
              // biome-ignore lint/suspicious/noArrayIndexKey: conditions have no id; order is stable
              key={i}
              condition={c}
              values={values[c.field]}
              onChange={(next) => setConditions((list) => list.map((x, j) => (j === i ? next : x)))}
              onRemove={() => setConditions((list) => list.filter((_, j) => j !== i))}
            />
          ))}
          <OptionPicker
            label="Add condition"
            placeholder="Add condition…"
            options={addOptions}
            selected={[]}
            onSelect={add}
          >
            <Button
              type="button"
              variant="ghost"
              size={conditions.length ? "icon-xs" : "xs"}
              className="text-muted-foreground"
              aria-label="Add condition"
            >
              <Plus aria-hidden="true" />
              {conditions.length === 0 && "Add condition"}
            </Button>
          </OptionPicker>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <span className={cn(rowLabel, "pt-0")}>Then</span>
        <div className="flex flex-wrap items-center gap-1.5">
          <Select value={action} onValueChange={(v) => setAction(v as SlaAction)}>
            <SelectTrigger size="sm" aria-label="Action" className="text-[13px]">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="add">Add SLA</SelectItem>
              <SelectItem value="remove">Remove SLA</SelectItem>
            </SelectContent>
          </Select>
          {action === "add" && (
            <>
              <Select value={duration} onValueChange={(v) => setDuration(v as SlaDuration)}>
                <SelectTrigger size="sm" aria-label="Duration" className="text-[13px]">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {SLA_DURATION_KEYS.map((k) => (
                    <SelectItem key={k} value={k}>
                      {SLA_DURATIONS[k].label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Select value={start} onValueChange={(v) => setStart(v as SlaStart)}>
                <SelectTrigger size="sm" aria-label="Starts" className="text-[13px]">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {SLA_STARTS.map((s) => (
                    <SelectItem key={s} value={s}>
                      {SLA_START_LABELS[s]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </>
          )}
        </div>
        <div className="ml-auto flex items-center gap-2">
          <Button type="button" variant="ghost" size="sm" onClick={onCancel}>
            Cancel
          </Button>
          <Button type="submit" size="sm" disabled={!valid || busy}>
            Save
          </Button>
        </div>
      </div>
    </form>
  );
}

/** A grip that drags a rule to a new place in the list (the first matching rule wins). */
export function DragGrip({ label }: { label: string }) {
  return (
    <span
      className="absolute top-3.5 -left-6 cursor-grab text-muted-foreground opacity-0 group-hover/rule:opacity-100"
      title={label}
    >
      <GripVertical className="size-4" aria-hidden="true" />
    </span>
  );
}
