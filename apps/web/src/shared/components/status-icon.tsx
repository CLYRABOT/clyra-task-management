import { cn } from "@clyra/ui/lib/utils";

export type StatusKind = "backlog" | "todo" | "started" | "review" | "done" | "canceled";

/** Workflow state glyph, colored by state type (design §4.2). */
export function StatusIcon({ kind, className }: { kind: StatusKind; className?: string }) {
  const common = cn("size-3.5 shrink-0", className);
  switch (kind) {
    case "backlog":
      return (
        <svg viewBox="0 0 14 14" className={common} aria-hidden="true">
          <circle
            cx="7"
            cy="7"
            r="5.5"
            fill="none"
            stroke="#a1a1aa"
            strokeWidth="1.5"
            strokeDasharray="2 2.1"
          />
        </svg>
      );
    case "todo":
      return (
        <svg viewBox="0 0 14 14" className={common} aria-hidden="true">
          <circle cx="7" cy="7" r="5.5" fill="none" stroke="#a1a1aa" strokeWidth="1.5" />
        </svg>
      );
    case "started":
    case "review": {
      const color = kind === "started" ? "#f59e0b" : "#3b82f6";
      return (
        <svg viewBox="0 0 14 14" className={common} aria-hidden="true">
          <circle cx="7" cy="7" r="5.5" fill="none" stroke={color} strokeWidth="1.5" />
          <path
            d={
              kind === "started"
                ? "M7 3.5a3.5 3.5 0 0 1 0 7z"
                : "M7 3.5a3.5 3.5 0 1 1-3.03 1.75L7 7z"
            }
            fill={color}
          />
        </svg>
      );
    }
    case "done":
      return (
        <svg viewBox="0 0 14 14" className={common} aria-hidden="true">
          <circle cx="7" cy="7" r="6.25" fill="#22c55e" />
          <path
            d="M4.4 7.2l1.8 1.8 3.5-3.6"
            fill="none"
            stroke="white"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );
    case "canceled":
      return (
        <svg viewBox="0 0 14 14" className={common} aria-hidden="true">
          <circle cx="7" cy="7" r="6.25" fill="#a1a1aa" />
          <path d="M5 5l4 4M9 5l-4 4" stroke="white" strokeWidth="1.5" strokeLinecap="round" />
        </svg>
      );
  }
}

/** Priority bars: 1 urgent … 4 low, 0 none. */
export function PriorityIcon({
  level,
  className,
}: {
  level: 0 | 1 | 2 | 3 | 4;
  className?: string;
}) {
  if (level === 1) {
    return (
      <svg viewBox="0 0 14 14" className={cn("size-3.5", className)} aria-hidden="true">
        <rect x="1" y="1" width="12" height="12" rx="3" fill="#f97316" />
        <path d="M7 4v3.6M7 9.6v.2" stroke="white" strokeWidth="1.6" strokeLinecap="round" />
      </svg>
    );
  }
  const filled = level === 0 ? 0 : 5 - level;
  return (
    <svg viewBox="0 0 14 14" className={cn("size-3.5", className)} aria-hidden="true">
      {[0, 1, 2].map((i) => (
        <rect
          key={i}
          x={2 + i * 4}
          y={9 - i * 3}
          width="2.4"
          height={3 + i * 3}
          rx="0.8"
          className={i < filled ? "fill-foreground/70" : "fill-foreground/15"}
        />
      ))}
    </svg>
  );
}

/**
 * Glyph for a team's workflow state, drawn in the state's own color. `progress` (0–1) sets how
 * full a "started" circle is, so In Review reads as further along than In Progress.
 */
export function WorkflowStateIcon({
  type,
  color,
  progress = 0.5,
  className,
}: {
  type: "triage" | "backlog" | "unstarted" | "started" | "completed" | "canceled";
  color: string;
  progress?: number;
  className?: string;
}) {
  const common = cn("size-3.5 shrink-0", className);
  switch (type) {
    case "triage":
    case "backlog":
      return (
        <svg viewBox="0 0 14 14" className={common} aria-hidden="true">
          <circle
            cx="7"
            cy="7"
            r="5.5"
            fill="none"
            stroke={color}
            strokeWidth="1.5"
            strokeDasharray="2 2.1"
          />
        </svg>
      );
    case "unstarted":
      return (
        <svg viewBox="0 0 14 14" className={common} aria-hidden="true">
          <circle cx="7" cy="7" r="5.5" fill="none" stroke={color} strokeWidth="1.5" />
        </svg>
      );
    case "started": {
      const p = Math.min(Math.max(progress, 0.1), 0.9);
      const angle = p * 2 * Math.PI;
      const x = 7 + 3.5 * Math.sin(angle);
      const y = 7 - 3.5 * Math.cos(angle);
      const large = p > 0.5 ? 1 : 0;
      return (
        <svg viewBox="0 0 14 14" className={common} aria-hidden="true">
          <circle cx="7" cy="7" r="5.5" fill="none" stroke={color} strokeWidth="1.5" />
          <path d={`M7 7V3.5A3.5 3.5 0 ${large} 1 ${x} ${y}z`} fill={color} />
        </svg>
      );
    }
    case "completed":
      return (
        <svg viewBox="0 0 14 14" className={common} aria-hidden="true">
          <circle cx="7" cy="7" r="6.25" fill={color} />
          <path
            d="M4.4 7.2l1.8 1.8 3.5-3.6"
            fill="none"
            stroke="white"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );
    case "canceled":
      return (
        <svg viewBox="0 0 14 14" className={common} aria-hidden="true">
          <circle cx="7" cy="7" r="6.25" fill={color} />
          <path d="M5 5l4 4M9 5l-4 4" stroke="white" strokeWidth="1.5" strokeLinecap="round" />
        </svg>
      );
  }
}
