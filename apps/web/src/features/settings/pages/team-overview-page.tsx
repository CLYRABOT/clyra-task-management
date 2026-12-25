/**
 * A team's settings overview: one row per settings area with its current value, so the team's
 * setup reads at a glance and each area is one click away. The areas' own pages keep the tabs.
 */
import type { SyncedTeam } from "@clyra/domain";
import { Link } from "@tanstack/react-router";
import {
  Archive,
  ArrowRightLeft,
  ChevronLeft,
  ChevronRight,
  CircleDot,
  LogOut,
  RefreshCcw,
  Settings2,
  ShieldCheck,
  Tag,
  Trash2,
  Users,
} from "lucide-react";
import { type ReactNode, useState } from "react";
import {
  LeaveTeamDialog,
  RetiredTeamBanner,
  TeamIcon,
  useIssueCountsByTeam,
  useLabels,
  useTeamByKey,
  useTeamMembers,
  useTeamPermissions,
  useWorkflowStates,
} from "#/features/issues/index.ts";
import { SettingsFrame } from "#/shared/components/settings-frame.tsx";
import { useMe } from "#/shared/lib/use-me.ts";
import { useCurrentWorkspace } from "#/shared/lib/use-workspace.ts";
import { DeleteTeamDialog } from "../components/delete-team-dialog.tsx";
import { MoveIssuesDialog } from "../components/move-issues-dialog.tsx";
import { RetireTeamDialog } from "../components/retire-team-dialog.tsx";
import { TeamHierarchySection } from "../components/team-hierarchy-section.tsx";

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function TeamOverviewPage({ teamKey }: { teamKey: string }) {
  const workspace = useCurrentWorkspace();
  const team = useTeamByKey(workspace.id, teamKey);
  if (!team)
    return (
      <SettingsFrame title="Team not found">
        <p className="text-[13px] text-muted-foreground">
          There's no team {teamKey.toUpperCase()} here, or you can't see it.
        </p>
      </SettingsFrame>
    );
  return <Overview team={team} />;
}

function Overview({ team }: { team: SyncedTeam }) {
  const workspace = useCurrentWorkspace();
  const me = useMe();
  const members = useTeamMembers(team.id);
  const states = useWorkflowStates(team.id);
  const labels = useLabels(workspace.id).filter((l) => l.teamId === team.id && !l.isGroup);
  const can = useTeamPermissions(team, workspace.role);
  const [leaving, setLeaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [moving, setMoving] = useState(false);
  const [retiring, setRetiring] = useState(false);
  const issueCount = useIssueCountsByTeam(workspace.id).get(team.id) ?? 0;
  const params = { workspace: workspace.urlKey, teamKey: team.key };
  const onTeam = members.some((m) => m.principalId === me.user.id);
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <RetiredTeamBanner team={team} />
      <div className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto">
        <div className="mx-auto w-full max-w-2xl px-5 pt-8 pb-12 md:px-10 md:pt-12">
          <Link
            to="/$workspace/settings/teams"
            params={{ workspace: workspace.urlKey }}
            className="inline-flex items-center gap-1 text-[13px] text-muted-foreground hover:text-foreground"
          >
            <ChevronLeft className="size-3.5" aria-hidden />
            Teams
          </Link>
          <div className="mt-4 mb-8 flex flex-wrap items-end justify-between gap-3">
            <div className="flex items-center gap-3">
              <TeamIcon team={team} className="size-7" />
              <div>
                <h1 className="text-2xl font-semibold tracking-tight">{team.name}</h1>
                <p className="text-[13px] text-muted-foreground">
                  {team.private
                    ? "Only team members can see this team"
                    : "Accessible to all workspace members"}
                </p>
              </div>
            </div>
            <Link
              to="/$workspace/team/$teamKey"
              params={params}
              className="inline-flex items-center gap-0.5 text-[13px] text-muted-foreground hover:text-foreground"
            >
              Team overview
              <ChevronRight className="size-3.5" aria-hidden />
            </Link>
          </div>
          <div className="flex flex-col gap-8">
            <Group>
              <Row
                to="/$workspace/settings/teams/$teamKey/general"
                params={params}
                icon={<Settings2 />}
                title="General"
                description="Name, identifier, icon and time zone"
              />
              <Row
                to="/$workspace/settings/teams/$teamKey/members"
                params={params}
                icon={<Users />}
                title="Members"
                description="Who is on the team and their roles"
                value={plural(members.length, "member")}
              />
              <Row
                to="/$workspace/settings/teams/$teamKey/access"
                params={params}
                icon={<ShieldCheck />}
                title="Access and permissions"
                description="Visibility, joining and who may change the team"
                value={team.private ? "Private" : "Public"}
              />
            </Group>
            <TeamHierarchySection team={team} canManage={can.manage} />
            <Group title="Issues">
              <Row
                to="/$workspace/settings/teams/$teamKey/labels"
                params={params}
                icon={<Tag />}
                title="Labels"
                description="Labels only this team uses"
                value={labels.length ? plural(labels.length, "label") : "None"}
              />
              <Row
                to="/$workspace/settings/teams/$teamKey/workflow"
                params={params}
                icon={<CircleDot />}
                title="Statuses"
                description="The workflow issues move through"
                value={plural(states.length, "status", "statuses")}
              />
            </Group>
            <Group title="Workflows">
              <Row
                to="/$workspace/settings/teams/$teamKey/general"
                params={params}
                icon={<RefreshCcw />}
                title="Cycles"
                description="Time-boxed iterations for the team's work"
                value={team.cyclesEnabled ? "On" : "Off"}
              />
            </Group>
            {(onTeam || can.manage) && (
              <Group title="Danger zone">
                {onTeam && (
                  <button
                    type="button"
                    onClick={() => setLeaving(true)}
                    className="flex w-full items-center gap-3 px-4 py-3 text-left outline-none hover:bg-subtle focus-visible:bg-subtle"
                  >
                    <span className="text-muted-foreground [&_svg]:size-4" aria-hidden>
                      <LogOut />
                    </span>
                    <span className="flex-1">
                      <span className="block text-[13px] font-medium">Leave team</span>
                      <span className="block text-xs text-muted-foreground">
                        Stop seeing the team in your sidebar
                      </span>
                    </span>
                  </button>
                )}
                {can.manage && !team.retiredAt && issueCount > 0 && (
                  <button
                    type="button"
                    onClick={() => setMoving(true)}
                    className="flex w-full items-center gap-3 px-4 py-3 text-left outline-none hover:bg-subtle focus-visible:bg-subtle"
                  >
                    <span className="text-muted-foreground [&_svg]:size-4" aria-hidden>
                      <ArrowRightLeft />
                    </span>
                    <span className="flex-1">
                      <span className="block text-[13px] font-medium">Move all issues…</span>
                      <span className="block text-xs text-muted-foreground">
                        Send the team's issues to another team, with new identifiers
                      </span>
                    </span>
                  </button>
                )}
                {can.manage && !team.retiredAt && (
                  <button
                    type="button"
                    onClick={() => setRetiring(true)}
                    className="flex w-full items-center gap-3 px-4 py-3 text-left outline-none hover:bg-subtle focus-visible:bg-subtle"
                  >
                    <span className="text-muted-foreground [&_svg]:size-4" aria-hidden>
                      <Archive />
                    </span>
                    <span className="flex-1">
                      <span className="block text-[13px] font-medium">Retire team…</span>
                      <span className="block text-xs text-muted-foreground">
                        Freeze the team and its issues; restore it any time
                      </span>
                    </span>
                  </button>
                )}
                {can.manage && (
                  <button
                    type="button"
                    onClick={() => setDeleting(true)}
                    className="flex w-full items-center gap-3 px-4 py-3 text-left text-destructive outline-none hover:bg-subtle focus-visible:bg-subtle"
                  >
                    <span className="[&_svg]:size-4" aria-hidden>
                      <Trash2 />
                    </span>
                    <span className="flex-1">
                      <span className="block text-[13px] font-medium">Delete team…</span>
                      <span className="block text-xs text-muted-foreground">
                        Remove the team and its issues; restorable for 30 days
                      </span>
                    </span>
                  </button>
                )}
              </Group>
            )}
          </div>
        </div>
        <LeaveTeamDialog team={team} open={leaving} onOpenChange={setLeaving} />
        <DeleteTeamDialog team={team} open={deleting} onOpenChange={setDeleting} />
        <RetireTeamDialog
          team={team}
          open={retiring}
          onOpenChange={setRetiring}
          onMoveInstead={() => setMoving(true)}
        />
        <MoveIssuesDialog
          team={team}
          issueCount={issueCount}
          open={moving}
          onOpenChange={setMoving}
        />
      </div>
    </div>
  );
}

function Group({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <section aria-label={title ?? "Team setup"}>
      {title && <h2 className="mb-2 text-sm font-semibold">{title}</h2>}
      <div className="divide-y overflow-hidden rounded-lg border">{children}</div>
    </section>
  );
}

type RowTo =
  | "/$workspace/settings/teams/$teamKey/general"
  | "/$workspace/settings/teams/$teamKey/members"
  | "/$workspace/settings/teams/$teamKey/access"
  | "/$workspace/settings/teams/$teamKey/labels"
  | "/$workspace/settings/teams/$teamKey/workflow";

function Row({
  to,
  params,
  icon,
  title,
  description,
  value,
}: {
  to: RowTo;
  params: { workspace: string; teamKey: string };
  icon: ReactNode;
  title: string;
  description: string;
  value?: string;
}) {
  return (
    <Link
      to={to}
      params={params}
      aria-label={value ? `${title}: ${value}` : title}
      className="flex items-center gap-3 px-4 py-3 outline-none hover:bg-subtle focus-visible:bg-subtle"
    >
      <span className="text-muted-foreground [&_svg]:size-4" aria-hidden>
        {icon}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[13px] font-medium">{title}</span>
        <span className="block truncate text-xs text-muted-foreground">{description}</span>
      </span>
      {value && <span className="text-[13px] text-muted-foreground">{value}</span>}
      <ChevronRight className="size-4 text-muted-foreground" aria-hidden />
    </Link>
  );
}
