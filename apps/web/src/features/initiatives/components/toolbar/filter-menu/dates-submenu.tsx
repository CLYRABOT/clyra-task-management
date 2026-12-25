/** The filter menu's page for one date field: presets, then a custom day before or after. */
import { Button } from "@clyra/ui/components/button";
import { CommandGroup, CommandItem } from "@clyra/ui/components/command";
import { Input } from "@clyra/ui/components/input";
import { useState } from "react";
import { addCondition, type DateCondition, type DateField } from "../../../model/filters.ts";
import { updateFilter } from "../../../store/view-store.ts";
import { DATE_FIELD_META, todayIso } from "./field-options.tsx";

type Preset = { label: string; condition: DateCondition };

function presets(field: DateField): Preset[] {
  const c = <T extends Omit<DateCondition, "kind" | "field">>(rest: T) =>
    ({ kind: "date", field, ...rest }) as DateCondition;
  switch (field) {
    case "targetDate":
      return [
        { label: "Past due", condition: c({ op: "before", date: todayIso() }) },
        { label: "Due in the next 7 days", condition: c({ op: "inNext", days: 7 }) },
        { label: "Due in the next 30 days", condition: c({ op: "inNext", days: 30 }) },
        { label: "Due in the next 90 days", condition: c({ op: "inNext", days: 90 }) },
        { label: "Has a target date", condition: c({ op: "notEmpty" }) },
        { label: "No target date", condition: c({ op: "empty" }) },
      ];
    case "completedAt":
      return [
        { label: "In the last 7 days", condition: c({ op: "inLast", days: 7 }) },
        { label: "In the last 30 days", condition: c({ op: "inLast", days: 30 }) },
        { label: "In the last 90 days", condition: c({ op: "inLast", days: 90 }) },
        { label: "Not completed", condition: c({ op: "empty" }) },
      ];
    default:
      return [
        { label: "Today", condition: c({ op: "on", day: "today" }) },
        { label: "Yesterday", condition: c({ op: "on", day: "yesterday" }) },
        { label: "In the last day", condition: c({ op: "inLast", days: 1 }) },
        { label: "In the last 7 days", condition: c({ op: "inLast", days: 7 }) },
        { label: "In the last 30 days", condition: c({ op: "inLast", days: 30 }) },
        { label: "In the last 90 days", condition: c({ op: "inLast", days: 90 }) },
      ];
  }
}

export function DateFilterPage({
  workspaceId,
  field,
  onDone,
}: {
  workspaceId: string;
  field: DateField;
  onDone: () => void;
}) {
  const [day, setDay] = useState(todayIso());
  const add = (condition: DateCondition) => {
    updateFilter(workspaceId, (f) => addCondition(f, condition));
    onDone();
  };
  const label = DATE_FIELD_META[field].label;
  return (
    <>
      <CommandGroup>
        {presets(field).map((p) => (
          <CommandItem
            key={p.label}
            value={p.label}
            onSelect={() => add(p.condition)}
            className="text-[13px]"
          >
            {p.label}
          </CommandItem>
        ))}
      </CommandGroup>
      {/* Outside the command's keyboard handling, so typing a date doesn't move the selection. */}
      <fieldset
        className="flex items-center gap-1.5 border-t p-2"
        onKeyDown={(e) => e.stopPropagation()}
      >
        <legend className="sr-only">{label}: custom date</legend>
        <Input
          type="date"
          aria-label={`${label} date`}
          value={day}
          onChange={(e) => setDay(e.target.value)}
          className="h-7 flex-1 text-[12px]"
        />
        <Button
          size="xs"
          variant="outline"
          disabled={!day}
          onClick={() => add({ kind: "date", field, op: "before", date: day })}
        >
          Before
        </Button>
        <Button
          size="xs"
          variant="outline"
          disabled={!day}
          onClick={() => add({ kind: "date", field, op: "after", date: day })}
        >
          After
        </Button>
      </fieldset>
    </>
  );
}
