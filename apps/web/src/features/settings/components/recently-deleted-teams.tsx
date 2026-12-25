/** Administration → Teams → Recently deleted (T10): teams that can still be restored. */
import type { AdminTeamRow } from "@clyra/domain";
import { Button } from "@clyra/ui/components/button";
import { toast } from "@clyra/ui/components/sonner";
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { TeamIcon } from "#/features/issues/index.ts";
import { SettingsSection } from "#/shared/components/settings-frame.tsx";
import { useCurrentWorkspace } from "#/shared/lib/use-workspace.ts";
import { adminTeamsQuery, restoreTeam } from "../data/admin-teams.ts";

const RESTORE_DAYS = 30;
const DAY = 86_400_000;
const errorText = (e: unknown) => (e instanceof Error ? e.message : "Something went wrong");

export function RecentlyDeletedTeams({ teams }: { teams: AdminTeamRow[] }) {
  const workspace = useCurrentWorkspace();
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState<string | null>(null);
  if (teams.length === 0) return null;
  const restore = (t: AdminTeamRow) => {
    setBusy(t.id);
    restoreTeam(workspace.id, t.id)
      .then(() => {
        toast.success(`Restored ${t.name}`);
        return queryClient.invalidateQueries({ queryKey: adminTeamsQuery(workspace.id).queryKey });
      })
      .catch((e) => toast.error(errorText(e)))
      .finally(() => setBusy(null));
  };
  return (
    <SettingsSection
      title="Recently deleted"
      description={`Deleted teams can be restored for ${RESTORE_DAYS} days, with their issues, cycles and labels. After that they're removed for good.`}
    >
      <ul aria-label="Recently deleted teams" className="divide-y rounded-lg border">
        {teams.map((t) => {
          const left = Math.max(
            0,
            Math.ceil(
              (new Date(t.deletedAt ?? 0).getTime() + RESTORE_DAYS * DAY - Date.now()) / DAY,
            ),
          );
          return (
            <li key={t.id} className="flex items-center gap-3 px-4 py-2.5 text-[13px]">
              <TeamIcon team={t} />
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium">
                  {t.name} <span className="font-normal text-muted-foreground">{t.key}</span>
                </span>
                <span className="block text-xs text-muted-foreground">
                  {left === 1 ? "1 day left to restore" : `${left} days left to restore`}
                </span>
              </span>
              <Button
                size="sm"
                variant="outline"
                disabled={busy === t.id}
                onClick={() => restore(t)}
                aria-label={`Restore ${t.name}`}
              >
                Restore
              </Button>
            </li>
          );
        })}
      </ul>
    </SettingsSection>
  );
}
