import type { SyncedTeam } from "@clyra/domain";
import { cn } from "@clyra/ui/lib/utils";
import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { TeamIcon, useCanManageTeam, useTeamByKey } from "#/features/issues/index.ts";
import { SettingsFrame } from "#/shared/components/settings-frame.tsx";
import { useCurrentWorkspace } from "#/shared/lib/use-workspace.ts";

const TABS = [
  { label: "General", to: "/$workspace/settings/teams/$teamKey" },
  { label: "Members", to: "/$workspace/settings/teams/$teamKey/members" },
  { label: "Workflow", to: "/$workspace/settings/teams/$teamKey/workflow" },
  { label: "Labels", to: "/$workspace/settings/teams/$teamKey/labels" },
] as const;

/**
 * The frame of a team's settings pages: the team as the title and the General, Members,
 * Workflow and Labels tabs. `children` gets the team and whether the viewer may manage it.
 */
export function TeamSettingsFrame({
  teamKey,
  wide,
  actions,
  children,
}: {
  teamKey: string;
  wide?: boolean;
  actions?: (team: SyncedTeam, canManage: boolean) => ReactNode;
  children: (team: SyncedTeam, canManage: boolean) => ReactNode;
}) {
  const workspace = useCurrentWorkspace();
  const team = useTeamByKey(workspace.id, teamKey);
  const canManage = useCanManageTeam(team, workspace.role);
  if (!team)
    return (
      <SettingsFrame title="Team not found">
        <p className="text-[13px] text-muted-foreground">
          There's no team {teamKey.toUpperCase()} here, or you can't see it.
        </p>
      </SettingsFrame>
    );
  const params = { workspace: workspace.urlKey, teamKey: team.key };
  return (
    <SettingsFrame
      title={team.name}
      wide={wide}
      actions={actions?.(team, canManage)}
      description={
        <span className="inline-flex items-center gap-1.5">
          <TeamIcon team={team} />
          <span className="font-mono">{team.key}</span>
          {team.private && <span>· Private</span>}
        </span>
      }
    >
      <div className="flex flex-col gap-8">
        <nav aria-label="Team settings" className="-mt-4 flex gap-1 border-b">
          {TABS.map((t) => (
            <Link
              key={t.to}
              to={t.to}
              params={params}
              activeOptions={{ exact: true }}
              className={cn(
                "-mb-px border-b-2 border-transparent px-2.5 pb-2 text-[13px] text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50",
              )}
              activeProps={{
                className: "border-foreground font-medium text-foreground",
                "aria-current": "page",
              }}
            >
              {t.label}
            </Link>
          ))}
        </nav>
        {!canManage && (
          <p className="rounded-lg border bg-subtle px-4 py-3 text-[13px] text-muted-foreground">
            Only admins and members of {team.name} can change these settings.
          </p>
        )}
        {children(team, canManage)}
      </div>
    </SettingsFrame>
  );
}
