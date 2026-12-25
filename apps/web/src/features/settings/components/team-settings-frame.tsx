import type { SyncedTeam } from "@clyra/domain";
import { cn } from "@clyra/ui/lib/utils";
import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import {
  TeamIcon,
  type TeamPermissions,
  useTeamByKey,
  useTeamPermissions,
} from "#/features/issues/index.ts";
import { SettingsFrame } from "#/shared/components/settings-frame.tsx";
import { useCurrentWorkspace } from "#/shared/lib/use-workspace.ts";

const TABS = [
  { label: "Overview", to: "/$workspace/settings/teams/$teamKey" },
  { label: "General", to: "/$workspace/settings/teams/$teamKey/general" },
  { label: "Members", to: "/$workspace/settings/teams/$teamKey/members" },
  { label: "Workflow", to: "/$workspace/settings/teams/$teamKey/workflow" },
  { label: "Labels", to: "/$workspace/settings/teams/$teamKey/labels" },
  { label: "Templates", to: "/$workspace/settings/teams/$teamKey/templates" },
  { label: "Access", to: "/$workspace/settings/teams/$teamKey/access" },
] as const;

/**
 * The frame of a team's settings pages: the team as the title and the Overview, General, Members,
 * Workflow, Labels, Templates and Access tabs. `children` gets the team and what the viewer may change.
 */
export function TeamSettingsFrame({
  teamKey,
  wide,
  actions,
  children,
}: {
  teamKey: string;
  wide?: boolean;
  actions?: (team: SyncedTeam, can: TeamPermissions) => ReactNode;
  children: (team: SyncedTeam, can: TeamPermissions) => ReactNode;
}) {
  const workspace = useCurrentWorkspace();
  const team = useTeamByKey(workspace.id, teamKey);
  const can = useTeamPermissions(team, workspace.role);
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
      actions={actions?.(team, team.retiredAt ? { ...can, manage: false, settings: false } : can)}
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
        {team.retiredAt ? (
          <p className="rounded-lg border bg-subtle px-4 py-3 text-[13px] text-muted-foreground">
            {team.name} is retired. Restore it from the team's overview to change its settings.
          </p>
        ) : (
          !can.settings && (
            <p className="rounded-lg border bg-subtle px-4 py-3 text-[13px] text-muted-foreground">
              {can.role
                ? `Only owners of ${team.name} and workspace admins can change these settings.`
                : `Only admins and members of ${team.name} can change these settings.`}
            </p>
          )
        )}
        {children(team, team.retiredAt ? { ...can, manage: false, settings: false } : can)}
      </div>
    </SettingsFrame>
  );
}
