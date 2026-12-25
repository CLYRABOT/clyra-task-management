/** Team cycle settings: on/off, length, start day, cooldown, how far ahead, and auto-add rules. */
import { CYCLE_LIMITS, type CycleSettingsInput, type SyncedTeam, WEEKDAYS } from "@clyra/domain";
import { Button } from "@clyra/ui/components/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@clyra/ui/components/dialog";
import { Label } from "@clyra/ui/components/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@clyra/ui/components/select";
import { Switch } from "@clyra/ui/components/switch";
import { type ReactNode, useId, useMemo, useState } from "react";
import { updateCycleSettings } from "#/features/issues/index.ts";

type Settings = Required<CycleSettingsInput>;

const range = (min: number, max: number) =>
  Array.from({ length: max - min + 1 }, (_, i) => min + i);
const weeks = (n: number) => (n === 1 ? "1 week" : `${n} weeks`);

function fromTeam(team: SyncedTeam): Settings {
  const browserZone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  return {
    enabled: team.cyclesEnabled,
    durationWeeks: team.cycleDurationWeeks,
    startDay: team.cycleStartDay,
    cooldownWeeks: team.cycleCooldownWeeks,
    upcomingCount: team.cycleUpcomingCount,
    autoAddStarted: team.cycleAutoAddStarted,
    autoAddCompleted: team.cycleAutoAddCompleted,
    removeToBacklog: team.cycleRemoveToBacklog,
    // A team that never set one starts in the zone of whoever turns cycles on.
    timeZone: team.cyclesEnabled || team.timeZone !== "UTC" ? team.timeZone : browserZone,
  };
}

export function CycleSettingsDialog({
  team,
  open,
  onOpenChange,
}: {
  team: SyncedTeam;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        {/* Remounted on open, so it starts from the team's current settings. */}
        {open && <SettingsForm team={team} onDone={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}

function SettingsForm({ team, onDone }: { team: SyncedTeam; onDone: () => void }) {
  const [v, setV] = useState(() => fromTeam(team));
  const [saving, setSaving] = useState(false);
  const set = <K extends keyof Settings>(k: K, value: Settings[K]) =>
    setV((s) => ({ ...s, [k]: value }));
  const zones = useMemo(() => {
    const all = Intl.supportedValuesOf?.("timeZone") ?? [];
    return all.includes(v.timeZone) ? all : [v.timeZone, ...all];
  }, [v.timeZone]);

  async function save(patch: Partial<Settings>) {
    const current = { ...fromTeam(team), timeZone: team.timeZone };
    const changed = Object.fromEntries(
      Object.entries(patch).filter(([k, val]) => current[k as keyof Settings] !== val),
    ) as CycleSettingsInput;
    if (!Object.keys(changed).length) return onDone();
    setSaving(true);
    try {
      await updateCycleSettings(team.workspaceId, team.id, changed);
      onDone();
    } catch {
      // The sync engine shows the error.
    } finally {
      setSaving(false);
    }
  }

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void save(team.cyclesEnabled ? v : { ...v, enabled: true });
      }}
    >
      <DialogHeader>
        <DialogTitle>{team.cyclesEnabled ? "Cycle settings" : "Enable cycles"}</DialogTitle>
        <DialogDescription>
          Cycles are repeating, time-boxed periods for {team.name}. Unfinished issues move to the
          next cycle automatically when one ends.
        </DialogDescription>
      </DialogHeader>
      <div className="my-5 flex flex-col gap-4">
        <Row label="Cycle length">
          {(id) => (
            <NumberSelect
              id={id}
              value={v.durationWeeks}
              options={range(CYCLE_LIMITS.durationWeeks.min, CYCLE_LIMITS.durationWeeks.max)}
              format={weeks}
              onChange={(n) => set("durationWeeks", n)}
            />
          )}
        </Row>
        <Row label="Starts on">
          {(id) => (
            <NumberSelect
              id={id}
              value={v.startDay}
              options={range(0, 6)}
              format={(n) => WEEKDAYS[n] ?? ""}
              onChange={(n) => set("startDay", n)}
            />
          )}
        </Row>
        <Row label="Cooldown between cycles">
          {(id) => (
            <NumberSelect
              id={id}
              value={v.cooldownWeeks}
              options={range(CYCLE_LIMITS.cooldownWeeks.min, CYCLE_LIMITS.cooldownWeeks.max)}
              format={(n) => (n === 0 ? "None" : weeks(n))}
              onChange={(n) => set("cooldownWeeks", n)}
            />
          )}
        </Row>
        <Row label="Upcoming cycles">
          {(id) => (
            <NumberSelect
              id={id}
              value={v.upcomingCount}
              options={range(CYCLE_LIMITS.upcomingCount.min, CYCLE_LIMITS.upcomingCount.max)}
              format={String}
              onChange={(n) => set("upcomingCount", n)}
            />
          )}
        </Row>
        <Row label="Time zone">
          {(id) => (
            <Select value={v.timeZone} onValueChange={(z) => set("timeZone", z)}>
              <SelectTrigger id={id} size="sm" className="w-44 text-[13px]">
                <SelectValue />
              </SelectTrigger>
              <SelectContent className="max-h-72">
                {zones.map((z) => (
                  <SelectItem key={z} value={z} className="text-[13px]">
                    {z.replaceAll("_", " ")}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        </Row>
        <Row label="Add started issues to the current cycle">
          {(id) => (
            <Switch
              id={id}
              checked={v.autoAddStarted}
              onCheckedChange={(c) => set("autoAddStarted", c)}
            />
          )}
        </Row>
        <Row label="Add completed issues to the current cycle">
          {(id) => (
            <Switch
              id={id}
              checked={v.autoAddCompleted}
              onCheckedChange={(c) => set("autoAddCompleted", c)}
            />
          )}
        </Row>
        <Row label="Issues moved out of a cycle go to Backlog">
          {(id) => (
            <Switch
              id={id}
              checked={v.removeToBacklog}
              onCheckedChange={(c) => set("removeToBacklog", c)}
            />
          )}
        </Row>
      </div>
      <DialogFooter className="items-center">
        {team.cyclesEnabled && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="mr-auto text-destructive hover:text-destructive"
            disabled={saving}
            onClick={() => void save({ enabled: false })}
          >
            Turn off cycles
          </Button>
        )}
        <Button type="button" variant="outline" size="sm" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" size="sm" disabled={saving}>
          {team.cyclesEnabled ? "Save" : "Enable cycles"}
        </Button>
      </DialogFooter>
    </form>
  );
}

function Row({ label, children }: { label: string; children: (id: string) => ReactNode }) {
  const id = useId();
  return (
    <div className="flex items-center justify-between gap-4">
      <Label htmlFor={id} className="text-[13px] font-normal">
        {label}
      </Label>
      {children(id)}
    </div>
  );
}

function NumberSelect({
  id,
  value,
  options,
  format,
  onChange,
}: {
  id: string;
  value: number;
  options: number[];
  format: (n: number) => string;
  onChange: (n: number) => void;
}) {
  return (
    <Select value={String(value)} onValueChange={(s) => onChange(Number(s))}>
      <SelectTrigger id={id} size="sm" className="w-44 text-[13px]">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {options.map((n) => (
          <SelectItem key={n} value={String(n)} className="text-[13px]">
            {format(n)}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
