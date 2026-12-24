/** A team's settings: cycles and the sub-issue rules. More sections land here over time. */
import { WEEKDAYS } from "@clyra/domain";
import { Button } from "@clyra/ui/components/button";
import { Label } from "@clyra/ui/components/label";
import { Switch } from "@clyra/ui/components/switch";
import { type ReactNode, useId, useState } from "react";
import { CycleSettingsDialog } from "#/features/cycles/index.ts";
import {
  TeamIcon,
  type TeamPatch,
  updateTeam,
  useCanManageTeam,
  useTeamByKey,
} from "#/features/issues/index.ts";
import { PageHeader } from "#/shared/components/page-header.tsx";
import { useCurrentWorkspace } from "#/shared/lib/use-workspace.ts";

export function TeamSettingsPage({ teamKey }: { teamKey: string }) {
  const workspace = useCurrentWorkspace();
  const team = useTeamByKey(workspace.id, teamKey);
  const canManage = useCanManageTeam(team, workspace.role);
  const [cyclesOpen, setCyclesOpen] = useState(false);
  if (!team) return null;
  const save = (patch: TeamPatch) => void updateTeam(workspace.id, team.id, patch).catch(() => {});

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PageHeader>
        <TeamIcon team={team} />
        <span className="font-medium">{team.name}</span>
        <span className="text-muted-foreground">›</span>
        <h1 className="font-medium">Settings</h1>
      </PageHeader>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex max-w-2xl flex-col gap-8 px-4 py-8 md:px-8">
          {!canManage && (
            <p className="rounded-lg border bg-subtle px-4 py-3 text-[13px] text-muted-foreground">
              Only admins and members of {team.name} can change these settings.
            </p>
          )}
          <Section
            title="Cycles"
            description="Repeating, time-boxed periods that unfinished work rolls through."
          >
            <div className="flex items-center justify-between gap-4 px-4 py-3">
              <p className="text-[13px]">
                {team.cyclesEnabled
                  ? `${team.cycleDurationWeeks === 1 ? "1 week" : `${team.cycleDurationWeeks} weeks`}, starting ${WEEKDAYS[team.cycleStartDay]}`
                  : "Off"}
              </p>
              <Button
                size="xs"
                variant="outline"
                disabled={!canManage}
                onClick={() => setCyclesOpen(true)}
              >
                {team.cyclesEnabled ? "Edit cycles" : "Enable cycles"}
              </Button>
            </div>
          </Section>
          <Section
            title="Sub-issues"
            description="Keep parents and their sub-issues in step when work closes."
          >
            <Toggle
              label="Close the parent when all its sub-issues are done"
              hint="Once every sub-issue is completed or canceled, and at least one is completed, the parent is marked done."
              checked={team.autoCloseParent}
              disabled={!canManage}
              onChange={(v) => save({ autoCloseParent: v })}
            />
            <Toggle
              label="Close sub-issues when the parent closes"
              hint="Completing or canceling a parent does the same to its open sub-issues."
              checked={team.autoCloseChildren}
              disabled={!canManage}
              onChange={(v) => save({ autoCloseChildren: v })}
            />
          </Section>
        </div>
      </div>
      <CycleSettingsDialog team={team} open={cyclesOpen} onOpenChange={setCyclesOpen} />
    </div>
  );
}

function Section({
  title,
  description,
  children,
}: {
  title: string;
  description: string;
  children: ReactNode;
}) {
  return (
    <section aria-label={title} className="flex flex-col gap-3">
      <div>
        <h2 className="text-sm font-semibold">{title}</h2>
        <p className="mt-0.5 text-[13px] text-muted-foreground">{description}</p>
      </div>
      <div className="divide-y rounded-lg border">{children}</div>
    </section>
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
