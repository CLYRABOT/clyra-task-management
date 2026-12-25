/**
 * A team's home (Batch 3 T14): what the team is, what it pinned, who is on it, and the way into
 * its issues, projects, cycles and settings. Members get their own tab.
 */
import { issueIdentifier, type SyncedTeam, type SyncedTeamResource } from "@clyra/domain";
import { Button } from "@clyra/ui/components/button";
import { toast } from "@clyra/ui/components/sonner";
import { Textarea } from "@clyra/ui/components/textarea";
import { cn } from "@clyra/ui/lib/utils";
import { Link } from "@tanstack/react-router";
import {
  CircleDot,
  ExternalLink,
  FolderKanban,
  Layers,
  type LucideIcon,
  Pin,
  RefreshCcw,
  Settings,
  X,
} from "lucide-react";
import { useMemo, useState } from "react";
import {
  ContainerDocuments,
  JoinTeamButton,
  ProjectIcon,
  RetiredTeamBanner,
  TeamIcon,
  updateTeam,
  useExploreTeam,
  useIssues,
  useProjects,
  useTeamByKey,
  useTeamMembers,
  useTeamPermissions,
  useTeamResources,
  useUsers,
} from "#/features/issues/index.ts";
import { PageHeader } from "#/shared/components/page-header.tsx";
import { UserAvatar } from "#/shared/components/user-avatar.tsx";
import { useCurrentWorkspace } from "#/shared/lib/use-workspace.ts";
import { AddResourceDialog } from "../components/add-resource-dialog.tsx";
import { unpinTeamResource } from "../data/resources.ts";

export type TeamHomeTab = "overview" | "members" | "documents";
const errorText = (e: unknown) => (e instanceof Error ? e.message : "Something went wrong");
const ROLE = { owner: "Owner", member: "Member" } as const;

const tabClass = (active: boolean) =>
  cn(
    "inline-flex h-7 shrink-0 items-center rounded-md px-2.5 text-[13px] font-medium text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50",
    active && "bg-accent text-foreground",
  );

export function TeamHomePage({ teamKey, tab }: { teamKey: string; tab: TeamHomeTab }) {
  const workspace = useCurrentWorkspace();
  const team = useTeamByKey(workspace.id, teamKey);
  useExploreTeam(team);
  if (!team)
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-2 p-8 text-center">
        <Layers className="size-6 text-muted-foreground" aria-hidden />
        <h1 className="font-medium">Team not found</h1>
        <p className="text-[13px] text-muted-foreground">
          There's no team with the key {teamKey.toUpperCase()} in this workspace.
        </p>
      </div>
    );
  const params = { workspace: workspace.urlKey, teamKey: team.key };
  return (
    <>
      <PageHeader actions={<JoinTeamButton team={team} />}>
        <TeamIcon team={team} />
        <h1 className="truncate font-medium">{team.name}</h1>
      </PageHeader>
      <RetiredTeamBanner team={team} />
      <div className="flex h-11 shrink-0 items-center gap-1 border-b px-3 md:px-4">
        <nav aria-label="Team" className="flex items-center gap-0.5">
          <Link
            to="/$workspace/team/$teamKey"
            params={params}
            search={{}}
            aria-current={tab === "overview" ? "page" : undefined}
            className={tabClass(tab === "overview")}
          >
            Overview
          </Link>
          <Link
            to="/$workspace/team/$teamKey"
            params={params}
            search={{ tab: "members" }}
            aria-current={tab === "members" ? "page" : undefined}
            className={tabClass(tab === "members")}
          >
            Members
          </Link>
          <Link
            to="/$workspace/team/$teamKey"
            params={params}
            search={{ tab: "documents" }}
            aria-current={tab === "documents" ? "page" : undefined}
            className={tabClass(tab === "documents")}
          >
            Documents
          </Link>
        </nav>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto w-full max-w-3xl px-5 py-8 md:px-10">
          {tab === "members" ? (
            <Members team={team} />
          ) : tab === "documents" ? (
            <ContainerDocuments
              workspaceId={workspace.id}
              workspaceKey={workspace.urlKey}
              place={{ container: "team", teamId: team.id }}
              teamIds={[team.id]}
              canCreate={workspace.role !== "guest"}
            />
          ) : (
            <Overview team={team} />
          )}
        </div>
      </div>
    </>
  );
}

function Overview({ team }: { team: SyncedTeam }) {
  const workspace = useCurrentWorkspace();
  const can = useTeamPermissions(team, workspace.role);
  const members = useTeamMembers(team.id);
  const users = useUsers(workspace.id);
  const byId = useMemo(() => new Map(users.map((u) => [u.id, u])), [users]);
  const params = { workspace: workspace.urlKey, teamKey: team.key };
  const shown = members.slice(0, 8);
  return (
    <div className="flex flex-col gap-10">
      <section aria-label="About the team" className="flex flex-col gap-4">
        <div className="flex items-center gap-3">
          <TeamIcon team={team} className="size-8" />
          <div>
            <h2 className="text-xl font-semibold tracking-tight">{team.name}</h2>
            <p className="text-[13px] text-muted-foreground">
              <span className="font-mono">{team.key}</span> ·{" "}
              {team.private ? "Private team" : "Public team"}
            </p>
          </div>
        </div>
        <Description team={team} editable={can.manage} />
        <Link
          to="/$workspace/team/$teamKey"
          params={params}
          search={{ tab: "members" }}
          className="flex w-fit items-center gap-2 rounded-md text-[13px] text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50"
          aria-label={`${members.length} ${members.length === 1 ? "member" : "members"}`}
        >
          <span className="flex -space-x-1.5" aria-hidden>
            {shown.map((m) => {
              const u = byId.get(m.principalId);
              return (
                <UserAvatar
                  key={m.id}
                  id={m.principalId}
                  name={u?.name ?? "Someone"}
                  image={u?.image}
                  className="size-6 ring-2 ring-background"
                />
              );
            })}
          </span>
          {members.length} {members.length === 1 ? "member" : "members"}
        </Link>
      </section>

      <section aria-labelledby="team-quick-links">
        <h2 id="team-quick-links" className="mb-3 text-sm font-semibold">
          Go to
        </h2>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          <Link
            to="/$workspace/team/$teamKey/$view"
            params={{ ...params, view: "all" }}
            className={quickLinkClass}
          >
            <QuickLabel icon={CircleDot} label="Issues" />
          </Link>
          <Link to="/$workspace/team/$teamKey/projects" params={params} className={quickLinkClass}>
            <QuickLabel icon={FolderKanban} label="Projects" />
          </Link>
          {team.cyclesEnabled && (
            <Link to="/$workspace/team/$teamKey/cycles" params={params} className={quickLinkClass}>
              <QuickLabel icon={RefreshCcw} label="Cycles" />
            </Link>
          )}
          <Link to="/$workspace/settings/teams/$teamKey" params={params} className={quickLinkClass}>
            <QuickLabel icon={Settings} label="Settings" />
          </Link>
        </div>
      </section>

      <Resources team={team} canPin={can.settings} />
    </div>
  );
}

const quickLinkClass =
  "flex items-center gap-2 rounded-lg border px-3 py-2.5 text-[13px] font-medium outline-none hover:bg-subtle focus-visible:ring-2 focus-visible:ring-ring/50";

function QuickLabel({ icon: Icon, label }: { icon: LucideIcon; label: string }) {
  return (
    <>
      <Icon className="size-4 text-muted-foreground" aria-hidden />
      {label}
    </>
  );
}

function Description({ team, editable }: { team: SyncedTeam; editable: boolean }) {
  const workspace = useCurrentWorkspace();
  const [draft, setDraft] = useState(team.description ?? "");
  const [prev, setPrev] = useState(team.description);
  // Follow edits that arrive through sync while not typing.
  if (prev !== team.description) {
    setPrev(team.description);
    setDraft(team.description ?? "");
  }
  if (!editable)
    return team.description ? (
      <p className="text-[13px] whitespace-pre-wrap">{team.description}</p>
    ) : null;
  const save = () => {
    const next = draft.trim() || null;
    if (next === (team.description ?? null)) return;
    updateTeam(workspace.id, team.id, { description: next }).catch((e) => {
      toast.error(errorText(e));
      setDraft(team.description ?? "");
    });
  };
  return (
    <Textarea
      aria-label="Team description"
      placeholder="Add a description: what the team works on and how to reach it…"
      value={draft}
      maxLength={500}
      rows={2}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={save}
      className="min-h-0 resize-none border-transparent px-2 shadow-none hover:border-border focus-visible:border-border"
    />
  );
}

function Resources({ team, canPin }: { team: SyncedTeam; canPin: boolean }) {
  const workspace = useCurrentWorkspace();
  const resources = useTeamResources(team.id);
  const issues = useIssues({ workspaceId: workspace.id, teamId: team.id });
  const projects = useProjects(workspace.id);
  const [adding, setAdding] = useState(false);
  const issueById = useMemo(() => new Map(issues.map((i) => [i.id, i])), [issues]);
  const projectById = useMemo(() => new Map(projects.map((p) => [p.id, p])), [projects]);
  const pinnedIds = useMemo(
    () => new Set(resources.map((r) => r.targetId).filter((id): id is string => !!id)),
    [resources],
  );
  // A pin whose issue or project is gone (deleted, or not loaded here) stays out of sight.
  const visible = resources.filter(
    (r) =>
      r.kind === "link" ||
      (r.kind === "issue" && r.targetId && issueById.has(r.targetId)) ||
      (r.kind === "project" && r.targetId && projectById.has(r.targetId)),
  );
  const unpin = (r: SyncedTeamResource) =>
    unpinTeamResource(workspace.id, team.id, r.id).catch((e) => toast.error(errorText(e)));
  return (
    <section aria-labelledby="team-resources">
      <div className="mb-3 flex items-center justify-between">
        <h2 id="team-resources" className="text-sm font-semibold">
          Resources
        </h2>
        {canPin && (
          <Button size="sm" variant="ghost" onClick={() => setAdding(true)}>
            <Pin className="size-3.5" aria-hidden />
            Pin a resource
          </Button>
        )}
      </div>
      {visible.length === 0 ? (
        <p className="rounded-lg border border-dashed px-4 py-6 text-center text-[13px] text-muted-foreground">
          {canPin
            ? "Pin links, issues and projects the team comes back to."
            : "Nothing pinned yet."}
        </p>
      ) : (
        <ul aria-label="Pinned resources" className="divide-y rounded-lg border">
          {visible.map((r) => {
            const issue = r.targetId ? issueById.get(r.targetId) : undefined;
            const project = r.targetId ? projectById.get(r.targetId) : undefined;
            const name =
              r.kind === "link"
                ? (r.title ?? r.url ?? "")
                : issue
                  ? `${issueIdentifier(team.key, issue.number)} ${issue.title}`
                  : (project?.name ?? "");
            const rowClass =
              "flex min-w-0 flex-1 items-center gap-2.5 px-3 py-2.5 text-[13px] outline-none hover:bg-subtle focus-visible:bg-subtle";
            return (
              <li key={r.id} className="group flex items-center">
                {r.kind === "link" ? (
                  <a
                    href={r.url ?? "#"}
                    target="_blank"
                    rel="noreferrer noopener"
                    className={rowClass}
                  >
                    <ExternalLink className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                    <span className="truncate font-medium">{name}</span>
                    {r.title && (
                      <span className="truncate text-xs text-muted-foreground">{r.url}</span>
                    )}
                  </a>
                ) : issue ? (
                  <Link
                    to="/$workspace/issue/$identifier"
                    params={{
                      workspace: workspace.urlKey,
                      identifier: issueIdentifier(team.key, issue.number),
                    }}
                    className={rowClass}
                  >
                    <CircleDot className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                    <span className="font-mono text-xs text-muted-foreground">
                      {issueIdentifier(team.key, issue.number)}
                    </span>
                    <span className="truncate font-medium">{issue.title}</span>
                  </Link>
                ) : project ? (
                  <Link
                    to="/$workspace/project/$projectId"
                    params={{ workspace: workspace.urlKey, projectId: project.id }}
                    className={rowClass}
                  >
                    <ProjectIcon project={project} />
                    <span className="truncate font-medium">{project.name}</span>
                  </Link>
                ) : null}
                {canPin && (
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    className="mr-2 size-7 text-muted-foreground opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
                    aria-label={`Unpin ${name}`}
                    onClick={() => void unpin(r)}
                  >
                    <X className="size-3.5" aria-hidden />
                  </Button>
                )}
              </li>
            );
          })}
        </ul>
      )}
      <AddResourceDialog team={team} pinnedIds={pinnedIds} open={adding} onOpenChange={setAdding} />
    </section>
  );
}

function Members({ team }: { team: SyncedTeam }) {
  const workspace = useCurrentWorkspace();
  const can = useTeamPermissions(team, workspace.role);
  const members = useTeamMembers(team.id);
  const users = useUsers(workspace.id);
  const byId = useMemo(() => new Map(users.map((u) => [u.id, u])), [users]);
  const rows = useMemo(
    () =>
      members
        .map((m) => ({ m, u: byId.get(m.principalId) }))
        .sort(
          (a, b) =>
            Number(b.m.role === "owner") - Number(a.m.role === "owner") ||
            (a.u?.name ?? "").localeCompare(b.u?.name ?? ""),
        ),
    [members, byId],
  );
  return (
    <section aria-labelledby="team-members-heading">
      <div className="mb-3 flex items-center justify-between">
        <h2 id="team-members-heading" className="text-sm font-semibold">
          {members.length} {members.length === 1 ? "member" : "members"}
        </h2>
        {can.members && (
          <Button size="sm" variant="outline" asChild>
            <Link
              to="/$workspace/settings/teams/$teamKey/members"
              params={{ workspace: workspace.urlKey, teamKey: team.key }}
            >
              Add or remove members
            </Link>
          </Button>
        )}
      </div>
      <ul aria-label="Team members" className="divide-y rounded-lg border">
        {rows.map(({ m, u }) => (
          <li key={m.id} className="flex items-center gap-3 px-3 py-2.5">
            <UserAvatar id={m.principalId} name={u?.name ?? "Someone"} image={u?.image} />
            <div className="min-w-0 flex-1">
              <p className="truncate text-[13px] font-medium">{u?.name ?? "Unknown member"}</p>
              {u?.username && (
                <p className="truncate text-xs text-muted-foreground">@{u.username}</p>
              )}
            </div>
            <span className="text-xs text-muted-foreground">{ROLE[m.role]}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
