/** Cycle visuals and the cycle picker, shared by the issue screens and the cycles feature. */
import {
  addDays,
  type CyclePhase,
  cycleName,
  cyclePhase,
  type SyncedCycle,
  todayIn,
} from "@clyra/domain";
import { cn } from "@clyra/ui/lib/utils";
import type { ReactElement } from "react";
import { shortDate } from "../lib/format.ts";
import { CyclePreview } from "./picker-previews.tsx";
import { OptionPicker } from "./pickers.tsx";

/** "Dec 21 – Jan 3": the end shown is the last day in the cycle (endsOn is exclusive). */
export function cycleRange(c: Pick<SyncedCycle, "startsOn" | "endsOn">): string {
  return `${shortDate(c.startsOn)} – ${shortDate(addDays(c.endsOn, -1))}`;
}

/**
 * A ring: dashed for an upcoming cycle, filling with `progress` (0–1) for the running one, full
 * for a past one.
 */
export function CycleIcon({
  phase,
  progress = 0,
  className,
}: {
  phase: CyclePhase | "none";
  progress?: number;
  className?: string;
}) {
  const r = 6;
  const c = 2 * Math.PI * r;
  const fill = phase === "past" ? 1 : phase === "current" ? Math.max(0.08, progress) : 0;
  return (
    <svg
      viewBox="0 0 16 16"
      aria-hidden="true"
      className={cn(
        "size-3.5 shrink-0",
        phase === "current" ? "text-primary" : "text-muted-foreground",
        className,
      )}
    >
      <circle
        cx="8"
        cy="8"
        r={r}
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeDasharray={phase === "upcoming" || phase === "none" ? "2 2" : undefined}
        opacity={phase === "current" ? 0.35 : 1}
      />
      {fill > 0 && phase === "current" && (
        <circle
          cx="8"
          cy="8"
          r={r}
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeDasharray={`${fill * c} ${c}`}
          transform="rotate(-90 8 8)"
          strokeLinecap="round"
        />
      )}
    </svg>
  );
}

/** How far through its days a cycle is, 0–1. */
export function cycleElapsed(c: Pick<SyncedCycle, "startsOn" | "endsOn">, today: string): number {
  const total = Date.parse(c.endsOn) - Date.parse(c.startsOn);
  const gone = Date.parse(today) - Date.parse(c.startsOn) + 86_400_000 / 2;
  return Math.min(1, Math.max(0, gone / total));
}

/** Picker over a team's open cycles (current first), plus "No cycle". */
export function CyclePicker({
  cycles,
  timeZone,
  value,
  onChange,
  children,
}: {
  cycles: SyncedCycle[];
  timeZone: string;
  value: string | null;
  onChange: (cycleId: string | null) => void;
  children: ReactElement;
}) {
  const today = todayIn(timeZone);
  const open = cycles
    .filter((c) => cyclePhase(c, today) !== "past")
    .sort((a, b) => a.startsOn.localeCompare(b.startsOn));
  return (
    <OptionPicker
      label="Add to cycle"
      selected={[value ?? "none"]}
      onSelect={(v) => onChange(v === "none" ? null : v)}
      options={[
        { value: "none", label: "No cycle", icon: <CycleIcon phase="none" /> },
        ...open.map((c) => {
          const phase = cyclePhase(c, today);
          return {
            value: c.id,
            label: `${cycleName(c)}${phase === "current" ? " (current)" : ""} · ${cycleRange(c)}`,
            icon: <CycleIcon phase={phase} progress={cycleElapsed(c, today)} />,
            preview: <CyclePreview cycle={c} today={today} />,
          };
        }),
      ]}
    >
      {children}
    </OptionPicker>
  );
}
