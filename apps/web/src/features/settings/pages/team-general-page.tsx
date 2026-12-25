/** A team's General settings: name, cycles and the sub-issue rules. */
import { type SyncedTeam, teamKeySchema, WEEKDAYS } from "@clyra/domain";
import { Button } from "@clyra/ui/components/button";
import { ColorPicker } from "@clyra/ui/components/color-picker";
import { Input } from "@clyra/ui/components/input";
import { Label } from "@clyra/ui/components/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@clyra/ui/components/select";
import { toast } from "@clyra/ui/components/sonner";
import { Switch } from "@clyra/ui/components/switch";
import { useNavigate } from "@tanstack/react-router";
import { useId, useMemo, useState } from "react";
import { CycleSettingsDialog } from "#/features/cycles/index.ts";
import {
  EmojiPicker,
  TeamIcon,
  type TeamPatch,
  type TeamPermissions,
  updateCycleSettings,
  updateTeam,
} from "#/features/issues/index.ts";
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
  const navigate = useNavigate();
  const [cyclesOpen, setCyclesOpen] = useState(false);
  const [name, setName] = useState(team.name);
  const nameId = useId();
  const keyId = useId();
  const zoneId = useId();
  const [key, setKey] = useState(team.key);
  const [keyError, setKeyError] = useState<string | null>(null);
  const [prevKey, setPrevKey] = useState(team.key);
  // A rename from elsewhere (sync) replaces the draft.
  if (prevKey !== team.key) {
    setPrevKey(team.key);
    setKey(team.key);
  }
  const zones = useMemo(() => {
    const all = Intl.supportedValuesOf?.("timeZone") ?? [];
    return all.includes(team.timeZone) ? all : [team.timeZone, ...all];
  }, [team.timeZone]);
  const saveKey = () => {
    const parsed = teamKeySchema.safeParse(key);
    if (!parsed.success) return setKeyError(parsed.error.issues[0]?.message ?? "Invalid key");
    if (parsed.data === team.key) return;
    const next = parsed.data;
    const old = team.key;
    // The URL follows the key; the old one still resolves, but would look stale.
    const goTo = (teamKey: string) =>
      void navigate({
        to: "/$workspace/settings/teams/$teamKey",
        params: { workspace: workspace.urlKey, teamKey },
        replace: true,
      });
    updateTeam(workspace.id, team.id, { key: next }).catch((e: unknown) => {
      setKeyError(e instanceof Error ? e.message : "Couldn't save");
      setKey(old);
      goTo(old);
    });
    goTo(next);
  };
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
        <div className="divide-y rounded-lg border">
          <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
            <Label htmlFor={nameId} className="text-[13px] font-medium">
              Icon & Name
            </Label>
            <div className="flex w-full max-w-72 items-center gap-1">
              <ColorPicker
                value={team.color ?? "#5e6ad2"}
                label="Team colour"
                onChange={(color) => can.manage && save({ color })}
              />
              <EmojiPicker
                label="Team icon"
                onPick={(e) => can.manage && save({ icon: e.emoji ?? null })}
              >
                <button
                  type="button"
                  aria-label="Team icon"
                  disabled={!can.manage}
                  className="flex size-8 shrink-0 items-center justify-center rounded-md border outline-none enabled:hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring/50"
                >
                  <TeamIcon team={team} className="size-5 text-[11px]" />
                </button>
              </EmojiPicker>
              <Input
                id={nameId}
                value={name}
                disabled={!can.manage}
                maxLength={48}
                className="h-8 text-[13px]"
                onChange={(e) => setName(e.target.value)}
                onBlur={saveName}
                onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
              />
            </div>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
            <div className="min-w-0 flex-1">
              <Label htmlFor={keyId} className="text-[13px] font-medium">
                Identifier
              </Label>
              <p className="mt-0.5 text-[12px] text-muted-foreground">
                Issues are numbered {team.key}-123. Changing it renames them all; old links keep
                working{team.previousKeys.length ? ` (${team.previousKeys.join(", ")})` : ""}.
              </p>
            </div>
            <div className="flex w-full max-w-72 flex-col gap-1">
              <Input
                id={keyId}
                value={key}
                disabled={!can.manage}
                maxLength={5}
                aria-invalid={!!keyError}
                className="h-8 font-mono text-[13px] uppercase"
                onChange={(e) => {
                  setKey(e.target.value.toUpperCase());
                  setKeyError(null);
                }}
                onBlur={saveKey}
                onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
              />
              {keyError && <p className="text-[12px] text-destructive">{keyError}</p>}
            </div>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
            <div className="min-w-0 flex-1">
              <p id={zoneId} className="text-[13px] font-medium">
                Time zone
              </p>
              <p className="mt-0.5 text-[12px] text-muted-foreground">
                Cycles start and end at midnight here.
              </p>
            </div>
            <Select
              value={team.timeZone}
              disabled={!can.settings}
              onValueChange={(timeZone) =>
                void updateCycleSettings(workspace.id, team.id, { timeZone }).catch((e: unknown) =>
                  toast.error(e instanceof Error ? e.message : "Couldn't save"),
                )
              }
            >
              <SelectTrigger aria-labelledby={zoneId} className="w-72 text-[13px]">
                <SelectValue />
              </SelectTrigger>
              <SelectContent className="max-h-72">
                {zones.map((z) => (
                  <SelectItem key={z} value={z}>
                    {z}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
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
