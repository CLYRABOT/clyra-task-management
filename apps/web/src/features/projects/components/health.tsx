/** Project health (from the latest update): an icon, a label and a picker. */
import { PROJECT_HEALTH, type ProjectHealth } from "@clyra/domain";
import { cn } from "@clyra/ui/lib/utils";
import type { ReactElement } from "react";
import { OptionPicker } from "#/features/issues/index.ts";

const COLOR: Record<ProjectHealth, string> = {
  on_track: "text-emerald-500",
  at_risk: "text-amber-500",
  off_track: "text-red-500",
};

export const healthLabel = (h: ProjectHealth) => PROJECT_HEALTH.find((x) => x.id === h)?.name ?? h;

export function HealthIcon({ health, className }: { health: ProjectHealth; className?: string }) {
  return (
    <svg
      viewBox="0 0 14 14"
      className={cn("size-3.5 shrink-0", COLOR[health], className)}
      aria-hidden="true"
    >
      <circle cx="7" cy="7" r="6" fill="none" stroke="currentColor" strokeWidth="1.5" />
      {health === "on_track" ? (
        <path
          d="M4.3 7.2 6.1 9l3.6-3.8"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      ) : health === "at_risk" ? (
        <path
          d="M7 3.8v3.7M7 9.6v.1"
          stroke="currentColor"
          strokeWidth="1.6"
          strokeLinecap="round"
        />
      ) : (
        <path
          d="m4.9 4.9 4.2 4.2m0-4.2-4.2 4.2"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
        />
      )}
    </svg>
  );
}

export function HealthBadge({ health, className }: { health: ProjectHealth; className?: string }) {
  return (
    <span
      className={cn("inline-flex items-center gap-1.5 text-[12px] font-medium", className)}
      data-health={health}
    >
      <HealthIcon health={health} />
      <span className={COLOR[health]}>{healthLabel(health)}</span>
    </span>
  );
}

export function HealthPicker({
  value,
  onChange,
  children,
}: {
  value: ProjectHealth;
  onChange: (health: ProjectHealth) => void;
  children: ReactElement;
}) {
  return (
    <OptionPicker
      label="Set health"
      selected={[value]}
      onSelect={(v) => onChange(v as ProjectHealth)}
      options={PROJECT_HEALTH.map((h) => ({
        value: h.id,
        label: h.name,
        icon: <HealthIcon health={h.id} />,
      }))}
    >
      {children}
    </OptionPicker>
  );
}
