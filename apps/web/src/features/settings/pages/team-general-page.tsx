/** A team's General settings: name, cycles and the sub-issue rules. */
import { type SyncedTeam, WEEKDAYS } from "@clyra/domain";
import { Button } from "@clyra/ui/components/button";
import { Input } from "@clyra/ui/components/input";
import { Label } from "@clyra/ui/components/label";
import { toast } from "@clyra/ui/components/sonner";
import { Switch } from "@clyra/ui/components/switch";
import { useId, useState } from "react";
import { CycleSettingsDialog } from "#/features/cycles/index.ts";
import { type TeamPatch, type TeamPermissions, updateTeam } from "#/features/issues/index.ts";
import { SettingsSection } from "#/shared/components/settings-frame.tsx";
import { useCurrentWorkspace } from "#/shared/lib/use-workspace.ts";
import { TeamSettingsFrame } from "../components/team-settings-frame.tsx";

export function TeamGeneralPage({ teamKey }: { teamKey: string }) {
  return (
    <TeamSettingsFrame teamKey={teamKey}>
      {(team, can) => <General key={team.id} team={team} can={can} />}
    </TeamSettingsFrame>
  );
}

function General({ team, can }: { team: SyncedTeam; can: TeamPermissions }) {
  const workspace = useCurrentWorkspace();
  const [cyclesOpen, setCyclesOpen] = useState(false);
  const [name, setName] = useState(team.name);
  const nameId = useId();
  const save = (patch: TeamPatch) =>
    void updateTeam(workspace.id, team.id, patch).catch((e: unknown) =>
      toast.error(e instanceof Error ? e.message : "Couldn't save"),
    );
  const saveName = () => {
    const next = name.trim();
    if (next.length < 2) return setName(team.name);
    if (next !== team.name) save({ name: next });
  };

  return (
    <>
      <SettingsSection title="Team">
        <div className="flex items-center justify-between gap-4 rounded-lg border px-4 py-3">
          <Label htmlFor={nameId} className="text-[13px] font-medium">
            Name
          </Label>
          <Input
            id={nameId}
            value={name}
            disabled={!can.manage}
            maxLength={48}
            className="h-8 max-w-64 text-[13px]"
            onChange={(e) => setName(e.target.value)}
            onBlur={saveName}
            onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
          />
        </div>
      </SettingsSection>
      <SettingsSection
        title="Cycles"
        description="Repeating, time-boxed periods that unfinished work rolls through."
      >
        <div className="flex items-center justify-between gap-4 rounded-lg border px-4 py-3">
          <p className="text-[13px]">
            {team.cyclesEnabled
              ? `${team.cycleDurationWeeks === 1 ? "1 week" : `${team.cycleDurationWeeks} weeks`}, starting ${WEEKDAYS[team.cycleStartDay]}`
              : "Off"}
          </p>
          <Button
            size="xs"
            variant="outline"
            disabled={!can.settings}
            onClick={() => setCyclesOpen(true)}
          >
            {team.cyclesEnabled ? "Edit cycles" : "Enable cycles"}
          </Button>
        </div>
      </SettingsSection>
      <SettingsSection
        title="Sub-issues"
        description="Keep parents and their sub-issues in step when work closes."
      >
        <div className="divide-y rounded-lg border">
          <Toggle
            label="Close the parent when all its sub-issues are done"
            hint="Once every sub-issue is completed or canceled, and at least one is completed, the parent is marked done."
            checked={team.autoCloseParent}
            disabled={!can.settings}
            onChange={(v) => save({ autoCloseParent: v })}
          />
          <Toggle
            label="Close sub-issues when the parent closes"
            hint="Completing or canceling a parent does the same to its open sub-issues."
            checked={team.autoCloseChildren}
            disabled={!can.settings}
            onChange={(v) => save({ autoCloseChildren: v })}
          />
        </div>
      </SettingsSection>
      <CycleSettingsDialog team={team} open={cyclesOpen} onOpenChange={setCyclesOpen} />
    </>
  );
}

function Toggle({
  label,
  hint,
  checked,
  disabled,
  onChange,
}: {
  label: string;
  hint: string;
  checked: boolean;
  disabled: boolean;
  onChange: (v: boolean) => void;
}) {
  const id = useId();
  return (
    <div className="flex items-start justify-between gap-4 px-4 py-3">
      <div>
        <Label htmlFor={id} className="text-[13px] font-medium">
          {label}
        </Label>
        <p className="mt-0.5 text-[12px] text-muted-foreground">{hint}</p>
      </div>
      <Switch id={id} checked={checked} disabled={disabled} onCheckedChange={onChange} />
    </div>
  );
}
