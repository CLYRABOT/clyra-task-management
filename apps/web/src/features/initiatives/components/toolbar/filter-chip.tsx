/**
 * One condition in the filter bar: field · operator · value · remove. The operator flips with a
 * click ("is" ↔ "is not"), and a set field's value opens a picker to change what's included.
 */
import { cn } from "@clyra/ui/lib/utils";
import { X } from "lucide-react";
import { OptionPicker } from "#/features/issues/index.ts";
import type { InitiativeLookups } from "../../data/use-initiative-list.ts";
import { type Condition, replaceCondition } from "../../model/filters.ts";
import { updateFilter } from "../../store/view-store.ts";
import {
  DATES_ICON,
  describeCondition,
  SET_FIELD_META,
  TEXT_ICON,
  valueOptions,
} from "./filter-menu/field-options.tsx";

const segment =
  "inline-flex h-full items-center gap-1.5 px-2 outline-none focus-visible:bg-accent focus-visible:text-foreground";
const button = cn(segment, "hover:bg-accent hover:text-foreground");

export function FilterChip({
  condition,
  index,
  workspaceId,
  lookups,
}: {
  condition: Condition;
  index: number;
  workspaceId: string;
  lookups: InitiativeLookups;
}) {
  const parts = describeCondition(condition, lookups);
  const text = `${parts.field} ${parts.op} ${parts.value}`;
  const replace = (next: Condition | null) =>
    updateFilter(workspaceId, (f) => replaceCondition(f, index, next));
  const icon =
    condition.kind === "set"
      ? SET_FIELD_META[condition.field].icon
      : condition.kind === "date"
        ? DATES_ICON
        : TEXT_ICON;

  const flip =
    condition.kind === "set"
      ? () => replace({ ...condition, op: condition.op === "is" ? "isNot" : "is" })
      : condition.kind === "text"
        ? () =>
            replace({ ...condition, op: condition.op === "contains" ? "notContains" : "contains" })
        : null;

  return (
    <fieldset className="m-0 inline-flex h-7 min-w-0 items-stretch divide-x overflow-hidden rounded-md border bg-background p-0 text-[12px] text-muted-foreground">
      <legend className="sr-only">Filter: {text}</legend>
      <span className={cn(segment, "text-foreground")}>
        <span aria-hidden="true">{icon}</span>
        {parts.field}
      </span>
      {flip ? (
        <button
          type="button"
          className={button}
          onClick={flip}
          aria-label={`Operator: ${parts.op}. Change`}
        >
          {parts.op}
        </button>
      ) : (
        <span className={segment}>{parts.op}</span>
      )}
      {condition.kind === "set" ? (
        <OptionPicker
          label={`Filter by ${SET_FIELD_META[condition.field].label.toLowerCase()}`}
          multiple
          selected={condition.values}
          onSelect={(v) => {
            const values = condition.values.includes(v)
              ? condition.values.filter((x) => x !== v)
              : [...condition.values, v];
            replace(values.length ? { ...condition, values } : null);
          }}
          options={valueOptions(condition.field, lookups)}
        >
          <button type="button" className={cn(button, "text-foreground")}>
            {parts.value}
          </button>
        </OptionPicker>
      ) : (
        <span className={cn(segment, "text-foreground")}>{parts.value}</span>
      )}
      <button
        type="button"
        className={cn(button, "px-1.5")}
        aria-label={`Remove filter ${text}`}
        onClick={() => replace(null)}
      >
        <X className="size-3" aria-hidden="true" />
      </button>
    </fieldset>
  );
}
