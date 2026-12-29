/**
 * A planned date with a resolution: a day, or a whole month, quarter, half-year or year. Typed
 * text ("Q4", "May 2027", "05/20/2027") is read by the domain parser, so the server agrees.
 */
import {
  type DateResolution,
  formatPeriod,
  type PlannedDate,
  parsePlannedDate,
  periodStart,
} from "@clyra/domain";
import { Button } from "@clyra/ui/components/button";
import { Calendar } from "@clyra/ui/components/calendar";
import { Popover, PopoverContent, PopoverTrigger } from "@clyra/ui/components/popover";
import { cn } from "@clyra/ui/lib/utils";
import { ChevronLeft, ChevronRight, CornerDownLeft } from "lucide-react";
import { type ReactElement, useState } from "react";

const RESOLUTIONS: { value: DateResolution; label: string }[] = [
  { value: "day", label: "Day" },
  { value: "month", label: "Month" },
  { value: "quarter", label: "Quarter" },
  { value: "half", label: "Half-year" },
  { value: "year", label: "Year" },
];

const pad = (n: number) => String(n).padStart(2, "0");
const iso = (y: number, m: number, d: number) => `${y}-${pad(m)}-${pad(d)}`;
const MONTHS = Array.from({ length: 12 }, (_, i) =>
  new Date(Date.UTC(2000, i, 1)).toLocaleDateString(undefined, { month: "short", timeZone: "UTC" }),
);

export function formatPlanned(value: PlannedDate | null | undefined): string | null {
  return value ? formatPeriod(value.date, value.resolution) : null;
}

export function PlannedDatePicker({
  label,
  value,
  onChange,
  children,
}: {
  /** Accessible name of the popover, e.g. "Target date". */
  label: string;
  value: PlannedDate | null;
  onChange: (value: PlannedDate | null) => void;
  children: ReactElement;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>{children}</PopoverTrigger>
      <PopoverContent align="start" className="w-[288px] p-0" aria-label={label}>
        {open && (
          <PlannedDatePanel
            value={value}
            onChange={(v) => {
              onChange(v);
              setOpen(false);
            }}
          />
        )}
      </PopoverContent>
    </Popover>
  );
}

function PlannedDatePanel({
  value,
  onChange,
}: {
  value: PlannedDate | null;
  onChange: (value: PlannedDate | null) => void;
}) {
  const now = new Date();
  const [resolution, setResolution] = useState<DateResolution>(value?.resolution ?? "day");
  const [year, setYear] = useState(() =>
    value ? Number(value.date.slice(0, 4)) : now.getFullYear(),
  );
  const selected = value?.resolution === resolution ? value.date : null;
  const pick = (date: string) => onChange({ date: periodStart(date, resolution), resolution });

  return (
    <div>
      <TypedDate onChange={onChange} />

      <fieldset className="flex gap-0.5 border-b p-1.5" aria-label="Precision">
        {RESOLUTIONS.map((r) => (
          <button
            key={r.value}
            type="button"
            aria-pressed={resolution === r.value}
            onClick={() => setResolution(r.value)}
            className={cn(
              "h-6 flex-1 rounded-md text-[11.5px] font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none",
              resolution === r.value && "bg-accent text-foreground",
            )}
          >
            {r.label}
          </button>
        ))}
      </fieldset>

      <div className="p-2">
        {resolution === "day" ? (
          <Calendar
            mode="single"
            className="mx-auto p-0 [--cell-size:--spacing(8)]"
            selected={selected ? new Date(`${selected}T00:00:00`) : undefined}
            defaultMonth={value ? new Date(`${value.date}T00:00:00`) : undefined}
            onSelect={(d) => d && pick(iso(d.getFullYear(), d.getMonth() + 1, d.getDate()))}
          />
        ) : resolution === "year" ? (
          <div className="grid grid-cols-3 gap-1">
            {Array.from({ length: 9 }, (_, i) => now.getFullYear() - 1 + i).map((y) => (
              <PeriodCell
                key={y}
                date={iso(y, 1, 1)}
                label={String(y)}
                selected={selected}
                onPick={pick}
              />
            ))}
          </div>
        ) : (
          <PeriodGrid
            resolution={resolution}
            year={year}
            onYear={setYear}
            selected={selected}
            onPick={pick}
          />
        )}
      </div>

      {value && (
        <div className="border-t p-1">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="w-full justify-start px-2 text-[13px] font-normal text-muted-foreground"
            onClick={() => onChange(null)}
          >
            Remove date
          </Button>
        </div>
      )}
    </div>
  );
}

/** Typed text read by the domain parser; Enter or a click on the reading picks it. */
function TypedDate({ onChange }: { onChange: (value: PlannedDate) => void }) {
  const [text, setText] = useState("");
  const parsed = text.trim() ? parsePlannedDate(text, new Date()) : null;
  return (
    <div className="border-b p-2">
      <div className="relative">
        <input
          // biome-ignore lint/a11y/noAutofocus: the popover opens to type or pick a date
          autoFocus
          aria-label="Type a date"
          placeholder="Try: May 2027, Q4, 05/20/2027"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && parsed) {
              e.preventDefault();
              onChange(parsed);
            }
          }}
          className="h-8 w-full rounded-md bg-transparent px-2 text-[13px] outline-none placeholder:text-muted-foreground"
        />
      </div>
      {text.trim() && (
        <button
          type="button"
          disabled={!parsed}
          onClick={() => parsed && onChange(parsed)}
          className="mt-1 flex h-8 w-full items-center gap-2 rounded-md px-2 text-left text-[13px] hover:bg-accent disabled:cursor-default disabled:text-muted-foreground disabled:hover:bg-transparent"
        >
          {parsed ? formatPeriod(parsed.date, parsed.resolution) : "Not a date we understand"}
          {parsed && (
            <CornerDownLeft className="ml-auto size-3.5 text-muted-foreground" aria-hidden />
          )}
        </button>
      )}
    </div>
  );
}

/** Months, quarters or halves of one year, with the year stepper above. */
function PeriodGrid({
  resolution,
  year,
  onYear,
  selected,
  onPick,
}: {
  resolution: Exclude<DateResolution, "day" | "year">;
  year: number;
  onYear: (update: (y: number) => number) => void;
  selected: string | null;
  onPick: (date: string) => void;
}) {
  const cell = (date: string, label: string) => (
    <PeriodCell key={date} date={date} label={label} selected={selected} onPick={onPick} />
  );
  return (
    <>
      <div className="mb-2 flex items-center justify-between px-1">
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          className="size-7"
          aria-label="Previous year"
          onClick={() => onYear((y) => y - 1)}
        >
          <ChevronLeft className="size-4" aria-hidden="true" />
        </Button>
        <span className="text-[13px] font-medium tabular-nums">{year}</span>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          className="size-7"
          aria-label="Next year"
          onClick={() => onYear((y) => y + 1)}
        >
          <ChevronRight className="size-4" aria-hidden="true" />
        </Button>
      </div>
      {resolution === "month" && (
        <div className="grid grid-cols-3 gap-1">
          {MONTHS.map((m, i) => cell(iso(year, i + 1, 1), m))}
        </div>
      )}
      {resolution === "quarter" && (
        <div className="grid grid-cols-2 gap-1">
          {[1, 2, 3, 4].map((q) => cell(iso(year, (q - 1) * 3 + 1, 1), `Q${q}`))}
        </div>
      )}
      {resolution === "half" && (
        <div className="grid grid-cols-2 gap-1">
          {cell(iso(year, 1, 1), "H1")}
          {cell(iso(year, 7, 1), "H2")}
        </div>
      )}
    </>
  );
}

function PeriodCell({
  date,
  label,
  selected,
  onPick,
}: {
  date: string;
  label: string;
  selected: string | null;
  onPick: (date: string) => void;
}) {
  return (
    <button
      type="button"
      aria-pressed={selected === date}
      onClick={() => onPick(date)}
      className={cn(
        "h-8 rounded-md text-[13px] transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none",
        selected === date && "bg-primary text-primary-foreground hover:bg-primary/90",
      )}
    >
      {label}
    </button>
  );
}
