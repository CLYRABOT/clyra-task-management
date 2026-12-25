/** One row of the advanced builder: field, operator, value, remove. */
import { Button } from "@clyra/ui/components/button";
import { Input } from "@clyra/ui/components/input";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "@clyra/ui/components/select";
import { ChevronDown, X } from "lucide-react";
import { OptionPicker } from "#/features/issues/index.ts";
import type { InitiativeLookups } from "../../../data/use-initiative-list.ts";
import {
  type Condition,
  DATE_FIELDS,
  type DateCondition,
  type DateField,
  type SetField,
} from "../../../model/filters.ts";
import {
  DATE_FIELD_META,
  describeCondition,
  MENU_SET_FIELDS,
  SET_FIELD_META,
  TEXT_LABEL,
  todayIso,
  valueOptions,
} from "../filter-menu/field-options.tsx";

const trigger = "h-7 gap-1 px-2 text-[12px]";

/** "set:owner", "date:targetDate" or "text": which field a condition is on. */
const fieldKey = (c: Condition) =>
  c.kind === "set" ? `set:${c.field}` : c.kind === "date" ? `date:${c.field}` : "text";

function blank(key: string): Condition {
  if (key === "text") return { kind: "text", op: "contains", value: "" };
  const [kind, field] = key.split(":");
  if (kind === "date") return { kind: "date", field: field as DateField, op: "notEmpty" };
  return { kind: "set", field: field as SetField, op: "is", values: [] };
}

const DATE_OPS: { id: DateCondition["op"]; label: string }[] = [
  { id: "before", label: "is before" },
  { id: "after", label: "is after" },
  { id: "inLast", label: "is in the last" },
  { id: "inNext", label: "is in the next" },
  { id: "on", label: "is on" },
  { id: "notEmpty", label: "is set" },
  { id: "empty", label: "is not set" },
];

function withDateOp(c: DateCondition, op: DateCondition["op"]): DateCondition {
  const base = { kind: "date" as const, field: c.field };
  if (op === "before" || op === "after")
    return { ...base, op, date: "date" in c ? c.date : todayIso() };
  if (op === "inLast" || op === "inNext") return { ...base, op, days: "days" in c ? c.days : 7 };
  if (op === "on") return { ...base, op, day: "day" in c ? c.day : "today" };
  return { ...base, op };
}

export function ConditionEditor({
  condition,
  onChange,
  onRemove,
  lookups,
}: {
  condition: Condition;
  onChange: (next: Condition) => void;
  onRemove: () => void;
  lookups: InitiativeLookups;
}) {
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <Select value={fieldKey(condition)} onValueChange={(k) => onChange(blank(k))}>
        <SelectTrigger aria-label="Field" className={`${trigger} w-40`}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectGroup>
            {MENU_SET_FIELDS.map((f) => (
              <SelectItem key={f} value={`set:${f}`} className="text-[13px]">
                {SET_FIELD_META[f].label}
              </SelectItem>
            ))}
          </SelectGroup>
          <SelectGroup>
            <SelectLabel className="text-[11px]">Dates</SelectLabel>
            {DATE_FIELDS.map((f) => (
              <SelectItem key={f} value={`date:${f}`} className="text-[13px]">
                {DATE_FIELD_META[f].label}
              </SelectItem>
            ))}
          </SelectGroup>
          <SelectGroup>
            <SelectItem value="text" className="text-[13px]">
              {TEXT_LABEL}
            </SelectItem>
          </SelectGroup>
        </SelectContent>
      </Select>

      {condition.kind === "set" && (
        <>
          <Select
            value={condition.op}
            onValueChange={(op) => onChange({ ...condition, op: op as "is" | "isNot" })}
          >
            <SelectTrigger aria-label="Operator" className={`${trigger} w-24`}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="is" className="text-[13px]">
                is
              </SelectItem>
              <SelectItem value="isNot" className="text-[13px]">
                is not
              </SelectItem>
            </SelectContent>
          </Select>
          <OptionPicker
            label={`Choose ${SET_FIELD_META[condition.field].plural}`}
            multiple
            selected={condition.values}
            options={valueOptions(condition.field, lookups)}
            onSelect={(v) =>
              onChange({
                ...condition,
                values: condition.values.includes(v)
                  ? condition.values.filter((x) => x !== v)
                  : [...condition.values, v],
              })
            }
          >
            <Button variant="outline" size="sm" className={`${trigger} min-w-32 justify-between`}>
              <span className="truncate">
                {condition.values.length
                  ? describeCondition(condition, lookups).value
                  : "Select values…"}
              </span>
              <ChevronDown className="size-3 opacity-60" aria-hidden="true" />
            </Button>
          </OptionPicker>
        </>
      )}

      {condition.kind === "date" && (
        <>
          <Select
            value={condition.op}
            onValueChange={(op) => onChange(withDateOp(condition, op as DateCondition["op"]))}
          >
            <SelectTrigger aria-label="Operator" className={`${trigger} w-36`}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {DATE_OPS.map((o) => (
                <SelectItem key={o.id} value={o.id} className="text-[13px]">
                  {o.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {(condition.op === "before" || condition.op === "after") && (
            <Input
              type="date"
              aria-label="Date"
              value={condition.date}
              onChange={(e) => e.target.value && onChange({ ...condition, date: e.target.value })}
              className="h-7 w-36 text-[12px]"
            />
          )}
          {(condition.op === "inLast" || condition.op === "inNext") && (
            <span className="inline-flex items-center gap-1.5 text-[12px] text-muted-foreground">
              <Input
                type="number"
                min={1}
                max={3650}
                aria-label="Number of days"
                value={condition.days}
                onChange={(e) => {
                  const days = Math.min(3650, Math.max(1, Math.round(Number(e.target.value))));
                  if (Number.isFinite(days)) onChange({ ...condition, days });
                }}
                className="h-7 w-16 text-[12px]"
              />
              days
            </span>
          )}
          {condition.op === "on" && (
            <Select
              value={condition.day}
              onValueChange={(day) =>
                onChange({ ...condition, day: day === "yesterday" ? "yesterday" : "today" })
              }
            >
              <SelectTrigger aria-label="Day" className={`${trigger} w-28`}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="today" className="text-[13px]">
                  Today
                </SelectItem>
                <SelectItem value="yesterday" className="text-[13px]">
                  Yesterday
                </SelectItem>
              </SelectContent>
            </Select>
          )}
        </>
      )}

      {condition.kind === "text" && (
        <>
          <Select
            value={condition.op}
            onValueChange={(op) => onChange({ ...condition, op: op as "contains" | "notContains" })}
          >
            <SelectTrigger aria-label="Operator" className={`${trigger} w-36`}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="contains" className="text-[13px]">
                contains
              </SelectItem>
              <SelectItem value="notContains" className="text-[13px]">
                doesn’t contain
              </SelectItem>
            </SelectContent>
          </Select>
          <Input
            aria-label="Text"
            placeholder="Text…"
            maxLength={200}
            value={condition.value}
            onChange={(e) => onChange({ ...condition, value: e.target.value })}
            className="h-7 w-44 text-[12px]"
          />
        </>
      )}

      <Button
        variant="ghost"
        size="icon"
        className="ml-auto size-7 text-muted-foreground"
        aria-label="Remove condition"
        onClick={onRemove}
      >
        <X className="size-3.5" aria-hidden="true" />
      </Button>
    </div>
  );
}
