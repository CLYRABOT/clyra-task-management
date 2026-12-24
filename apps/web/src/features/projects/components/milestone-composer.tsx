import { type MilestoneInput, newId, type PlannedDate } from "@clyra/domain";
import { Button } from "@clyra/ui/components/button";
import { cn } from "@clyra/ui/lib/utils";
import { CalendarClock, Diamond } from "lucide-react";
import { useRef, useState } from "react";
import { Pill } from "#/features/issues/index.ts";
import { formatPlanned, PlannedDatePicker } from "./planned-date-picker.tsx";

/**
 * Inline milestone form: name, description, target date. Adding keeps it open for the next one;
 * with `initial` it edits that milestone instead.
 */
export function MilestoneComposer({
  initial,
  onAdd,
  onCancel,
  className,
}: {
  initial?: MilestoneInput;
  onAdd: (milestone: MilestoneInput) => void;
  onCancel: () => void;
  className?: string;
}) {
  const [name, setName] = useState(initial?.name ?? "");
  const [description, setDescription] = useState(initial?.description ?? "");
  const [targetDate, setTargetDate] = useState<PlannedDate | null>(
    (initial?.targetDate as PlannedDate | null | undefined) ?? null,
  );
  const nameRef = useRef<HTMLInputElement>(null);
  const add = () => {
    if (!name.trim()) {
      nameRef.current?.focus();
      return;
    }
    onAdd({
      id: initial?.id ?? newId(),
      name: name.trim(),
      description: description.trim() || null,
      targetDate,
    });
    if (initial) return;
    // Ready for the next one, like Linear.
    setName("");
    setDescription("");
    setTargetDate(null);
    nameRef.current?.focus();
  };
  return (
    <div className={cn("border-t p-3", className)}>
      <div className="flex items-start gap-2">
        <Diamond className="mt-1.5 size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
        <div className="min-w-0 flex-1">
          <input
            ref={nameRef}
            // biome-ignore lint/a11y/noAutofocus: opened by the user to type a milestone
            autoFocus
            aria-label="Milestone name"
            placeholder="Milestone name"
            value={name}
            maxLength={80}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.metaKey && !e.ctrlKey) {
                e.preventDefault();
                add();
              } else if (e.key === "Escape") {
                e.stopPropagation();
                onCancel();
              }
            }}
            className="h-7 w-full bg-transparent text-[13px] font-medium outline-none placeholder:text-muted-foreground/60"
          />
          <input
            aria-label="Milestone description"
            placeholder="Add a description…"
            value={description}
            maxLength={2000}
            onChange={(e) => setDescription(e.target.value)}
            className="h-6 w-full bg-transparent text-[13px] text-muted-foreground outline-none placeholder:text-muted-foreground/60"
          />
        </div>
      </div>
      <div className="mt-2 flex items-center gap-2 pl-5.5">
        <PlannedDatePicker
          label="Milestone target date"
          value={targetDate}
          onChange={setTargetDate}
        >
          <Pill aria-label={`Milestone target date: ${formatPlanned(targetDate) ?? "None"}`}>
            <CalendarClock className="size-3.5 text-muted-foreground" aria-hidden="true" />
            {formatPlanned(targetDate) ?? "Target date"}
          </Pill>
        </PlannedDatePicker>
        <Button type="button" variant="ghost" size="sm" className="ml-auto h-7" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="button" size="sm" className="h-7" onClick={add} disabled={!name.trim()}>
          {initial ? "Save" : "Add milestone"}
        </Button>
      </div>
    </div>
  );
}
