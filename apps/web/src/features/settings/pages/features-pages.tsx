/** Settings → Features: Initiatives (on/off for the workspace) and Cycles (per team). */
import { WEEKDAYS } from "@clyra/domain";
import { Label } from "@clyra/ui/components/label";
import { toast } from "@clyra/ui/components/sonner";
import { Switch } from "@clyra/ui/components/switch";
import { useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ChevronRight } from "lucide-react";
import { useId, useState } from "react";
import { TeamIcon, useTeams } from "#/features/issues/index.ts";
import { SettingsFrame, SettingsSection } from "#/shared/components/settings-frame.tsx";
import { ApiError, api } from "#/shared/lib/api.ts";
import { meQuery } from "#/shared/lib/queries.ts";
import { useCurrentWorkspace } from "#/shared/lib/use-workspace.ts";

export function InitiativesSettingsPage() {
  const workspace = useCurrentWorkspace();
  const queryClient = useQueryClient();
  const admin = workspace.role === "owner" || workspace.role === "admin";
  const [busy, setBusy] = useState(false);
  const id = useId();
  const toggle = async (on: boolean) => {
    setBusy(true);
    try {
      await api(`/api/v1/workspaces/${workspace.id}/features`, {
        method: "PATCH",
        body: { initiatives: on },
      });
      await queryClient.fetchQuery({ ...meQuery, staleTime: 0 });
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : "Couldn't save");
    } finally {
      setBusy(false);
    }
  };
  return (
    <SettingsFrame
      title="Initiatives"
      description="Group projects into larger goals and post updates on how they're going."
    >
      <SettingsSection title="Availability">
        <div className="flex items-start justify-between gap-4 rounded-lg border px-4 py-3">
          <div>
            <Label htmlFor={id} className="text-[13px] font-medium">
              Enable initiatives
            </Label>
            <p className="mt-0.5 text-[12px] text-muted-foreground">
              {admin
                ? "When off, Initiatives leaves the sidebar for everyone. Existing initiatives are kept."
                : "Only workspace owners and admins can change this."}
            </p>
          </div>
          <Switch
            id={id}
            checked={workspace.features.initiatives}
            disabled={!admin || busy}
            onCheckedChange={(v) => void toggle(v)}
          />
        </div>
      </SettingsSection>
    </SettingsFrame>
  );
}

export function CyclesSettingsPage() {
  const workspace = useCurrentWorkspace();
  const teams = useTeams(workspace.id);
  return (
    <SettingsFrame
      title="Cycles"
      description="Cycles are set per team: how long they run, when they start, and what rolls over."
    >
      <SettingsSection title="Teams">
        <ul aria-label="Cycles by team" className="divide-y rounded-lg border">
          {teams.map((t) => (
            <li key={t.id}>
              <Link
                to="/$workspace/settings/teams/$teamKey/general"
                params={{ workspace: workspace.urlKey, teamKey: t.key }}
                className="flex items-center gap-3 px-4 py-2.5 text-[13px] hover:bg-accent/50"
              >
                <TeamIcon team={t} />
                <span className="flex-1 truncate font-medium">{t.name}</span>
                <span className="text-[12px] text-muted-foreground">
                  {t.cyclesEnabled
                    ? `Every ${t.cycleDurationWeeks === 1 ? "week" : `${t.cycleDurationWeeks} weeks`}, from ${WEEKDAYS[t.cycleStartDay]}`
                    : "Off"}
                </span>
                <ChevronRight className="size-4 text-muted-foreground" aria-hidden="true" />
              </Link>
            </li>
          ))}
          {teams.length === 0 && (
            <li className="px-4 py-6 text-center text-[13px] text-muted-foreground">
              No teams yet.
            </li>
          )}
        </ul>
      </SettingsSection>
    </SettingsFrame>
  );
}
