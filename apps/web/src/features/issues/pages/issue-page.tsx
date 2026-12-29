import {
  cycleName,
  cyclePhase,
  documentSlug,
  issueIdentifier,
  issueTitleSchema,
  PRIORITIES,
  type SyncedIssue,
} from "@clyra/domain";
import { Button } from "@clyra/ui/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@clyra/ui/components/dropdown-menu";
import { toast } from "@clyra/ui/components/sonner";
import { cn } from "@clyra/ui/lib/utils";
import { Link, useNavigate } from "@tanstack/react-router";
import {
  Archive,
  Box,
  CalendarClock,
  ChevronRight,
  CircleDashed,
  CopyPlus,
  Diamond,
  Ellipsis,
  FilePlus,
  FileQuestion,
  Flame,
  Plus,
  Tag,
  Trash2,
  Triangle,
  UserRound,
} from "lucide-react";
import { type ComponentProps, type ReactNode, useEffect, useState } from "react";
import { PageHeader } from "#/shared/components/page-header.tsx";
import { PriorityIcon } from "#/shared/components/status-icon.tsx";
import { UserAvatar } from "#/shared/components/user-avatar.tsx";
import { api } from "#/shared/lib/api.ts";
import { FavoriteButton } from "#/shared/lib/favorite-slot.tsx";
import { pushRecent } from "#/shared/lib/recent.ts";
import { useMe } from "#/shared/lib/use-me.ts";
import { useCurrentWorkspace } from "#/shared/lib/use-workspace.ts";
import { IssueActivity } from "../components/activity.tsx";
import { DueDate, LabelChip, StateIcon, TeamIcon } from "../components/bits.tsx";
import { ContainerDocuments } from "../components/container-documents.tsx";
import { CycleIcon, CyclePicker, cycleElapsed } from "../components/cycle-bits.tsx";
import { EmptyState } from "../components/empty-state.tsx";
import { IssueRow } from "../components/issue-card.tsx";
import { IssueCopyButtons, IssueCopyMenu, useIssueCopy } from "../components/issue-copy.tsx";
import {
  AssigneePicker,
  DueDatePicker,
  EstimatePicker,
  LabelsPicker,
  MilestonePicker,
  ParentPicker,
  PriorityPicker,
  ProjectPicker,
  StatusPicker,
  useIssuePickerShortcuts,
} from "../components/pickers.tsx";
import { ProjectIcon } from "../components/project-bits.tsx";
import { IssueRelations } from "../components/relations.tsx";
import { SlaBadge, SlaPicker, useSlaEnabled } from "../components/sla.tsx";
import { SubIssueComposer } from "../components/sub-issue-composer.tsx";
import { SubscribeButton } from "../components/subscribe-button.tsx";
import { archiveIssue, unarchiveIssue } from "../data/archive.ts";
import { useCycle, useTeamCycles } from "../data/cycles.ts";
import { createDocument, useDocumentTemplates } from "../data/documents.ts";
import {
  useAssignableUsers,
  useIssue,
  useIssueByIdentifier,
  useIssueLabels,
  useIssues,
  useLabels,
  useSubIssues,
  useTeam,
  useTeams,
  useUsers,
  useWorkflowStates,
} from "../data/hooks.ts";
import { deleteIssue, duplicateIssue, setIssueLabels, updateIssue } from "../data/mutations.ts";
import { useMilestones, useProject, useProjects } from "../data/project-hooks.ts";
import { LazyCommentComposer, LazyCommentThread } from "../editor/lazy-comments.tsx";
import { LazyDescriptionEditor } from "../editor/lazy-description.tsx";
import { relativeTime } from "../lib/format.ts";
import { useIssueLookups } from "../lib/lookups.ts";

export function IssuePage({ identifier }: { identifier: string }) {
  const workspace = useCurrentWorkspace();
  const issue = useIssueByIdentifier(workspace.id, identifier);
  const me = useMe();
  const moved = useMovedIssue(workspace, identifier, !issue);
  // Recent issues (S6): the search screen and O then I list them.
  const issueId = issue?.id;
  useEffect(() => {
    if (issueId) pushRecent("issues", me.user.id, workspace.id, issueId);
  }, [issueId, me.user.id, workspace.id]);
  if (!issue) {
    if (typeof moved === "object") return <ArchivedIssue issue={moved.archived} />;
    if (moved !== "missing") return null;
    return (
      <>
        <PageHeader>
          <h1 className="font-medium">{identifier.toUpperCase()}</h1>
        </PageHeader>
        <EmptyState
          icon={FileQuestion}
          title="Issue not found"
          description="It may have been deleted, or the link is wrong."
        />
      </>
    );
  }
  return <IssueDetail key={issue.id} issue={issue} />;
}

type ArchivedSyncedIssue = SyncedIssue & { archivedAt: string | null };
type Lookup = "checking" | "missing" | "found" | { archived: ArchivedSyncedIssue };

/**
 * An identifier the replica doesn't know may be an old one: the issue moved to another team
 * (T12), whose aliases only the server keeps. Ask it, and go to the issue's current address.
 * It may also be archived, which keeps it out of the replica: then it's shown read-only.
 */
function useMovedIssue(
  workspace: { id: string; urlKey: string },
  identifier: string,
  enabled: boolean,
): Lookup {
  const navigate = useNavigate();
  const teams = useTeams(workspace.id);
  const [state, setState] = useState<Lookup>("checking");
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    setState("checking");
    api<{ issue: ArchivedSyncedIssue }>(
      `/api/v1/workspaces/${workspace.id}/resolve-issue/${encodeURIComponent(identifier)}`,
    )
      .then(({ issue }) => {
        const team = teams.find((t) => t.id === issue.teamId);
        const now = team && issueIdentifier(team.key, issue.number);
        if (!live) return;
        if (!now) return setState("missing");
        if (now.toUpperCase() === identifier.toUpperCase())
          return setState(issue.archivedAt ? { archived: issue } : "missing");
        setState("found");
        void navigate({
          to: "/$workspace/issue/$identifier",
          params: { workspace: workspace.urlKey, identifier: now },
          replace: true,
        });
      })
      .catch(() => live && setState("missing"));
    return () => {
      live = false;
    };
  }, [enabled, identifier, workspace.id, workspace.urlKey, teams, navigate]);
  return state;
}

/**
 * An archived issue (T16) is read-only until restored (IS4), so it gets no editors, pickers or
 * comment box (IS3): what it says, and a way back. Restoring brings it into the replica, and the
 * page turns into the usual one.
 */
function ArchivedIssue({ issue }: { issue: ArchivedSyncedIssue }) {
  const workspace = useCurrentWorkspace();
  const team = useTeam(issue.teamId);
  const states = useWorkflowStates(issue.teamId);
  const users = useUsers(workspace.id);
  const [restoring, setRestoring] = useState(false);
  const identifier = issueIdentifier(team?.key ?? "?", issue.number);
  const state = states.find((s) => s.id === issue.stateId);
  const assignee = users.find((u) => u.id === issue.assigneeId);
  const restore = () => {
    setRestoring(true);
    unarchiveIssue(workspace.id, issue.id)
      .then(() => toast.success(`Restored ${identifier}`))
      .catch((e: unknown) => {
        setRestoring(false);
        toast.error(e instanceof Error ? e.message : "Couldn't restore");
      });
  };
  return (
    <>
      <PageHeader>
        <h1 className="font-medium">{identifier}</h1>
      </PageHeader>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex w-full max-w-3xl flex-col gap-6 px-5 py-8 md:px-10">
          <div
            role="status"
            className="flex flex-wrap items-center gap-3 rounded-lg border bg-subtle px-4 py-3 text-[13px]"
          >
            <Archive className="size-4 text-muted-foreground" aria-hidden="true" />
            <span className="flex-1">
              This issue is archived. It's read-only until you restore it.
            </span>
            <Button size="sm" variant="outline" disabled={restoring} onClick={restore}>
              Restore
            </Button>
          </div>
          <h2 className="text-2xl font-semibold">{issue.title}</h2>
          <dl className="grid grid-cols-[max-content_1fr] gap-x-6 gap-y-2 text-[13px]">
            <dt className="text-muted-foreground">Status</dt>
            <dd>{state?.name ?? "Unknown"}</dd>
            <dt className="text-muted-foreground">Assignee</dt>
            <dd>{assignee?.name ?? "No assignee"}</dd>
            <dt className="text-muted-foreground">Archived</dt>
            <dd>{issue.archivedAt ? relativeTime(issue.archivedAt) : ""}</dd>
          </dl>
          {issue.description && (
            <p className="whitespace-pre-wrap text-[14px] leading-relaxed">{issue.description}</p>
          )}
          <p className="text-[13px] text-muted-foreground">
            Comments and activity show again once the issue is restored.
          </p>
        </div>
      </div>
    </>
  );
}

function IssueDetail({ issue }: { issue: SyncedIssue }) {
  const workspace = useCurrentWorkspace();
  const slaOn = useSlaEnabled(issue);
  const me = useMe();
  const navigate = useNavigate();
  const team = useTeam(issue.teamId);
  const states = useWorkflowStates(issue.teamId);
  const users = useUsers(workspace.id);
  const labels = useLabels(workspace.id);
  const issueLabels = useIssueLabels(issue.id);
  const subIssues = useSubIssues(issue.id);
  const [addingSub, setAddingSub] = useState(false);
  const parent = useIssue(issue.parentId);
  const teamIssues = useIssues({ workspaceId: workspace.id, teamId: issue.teamId });
  const lookups = useIssueLookups(workspace.id);
  const allProjects = useProjects(workspace.id);
  const project = useProject(issue.projectId);
  const milestones = useMilestones(issue.projectId);
  const milestone = milestones.find((m) => m.id === issue.milestoneId);
  const teamCycles = useTeamCycles(team);
  const cycle = useCycle(issue.cycleId);
  const key = team?.key ?? "?";
  const identifier = issueIdentifier(key, issue.number);
  const state = states.find((s) => s.id === issue.stateId);
  const assignee = users.find((u) => u.id === issue.assigneeId);
  const assignable = useAssignableUsers(workspace.id, issue.teamId);
  const update = (patch: Parameters<typeof updateIssue>[2]) =>
    void updateIssue(workspace.id, issue.id, patch);
  useIssuePickerShortcuts();
  const copy = useIssueCopy({ issue, identifier, states });

  const doneCount = subIssues.filter((i) => i.completedAt).length;

  // Documents of this issue (DOC15), optionally from a template (DOC16).
  const templates = useDocumentTemplates(workspace.id, [issue.teamId]);
  const newDocument = (template: (typeof templates)[number] | null = null) => {
    const { id } = createDocument(workspace.id, {
      place: { container: "issue", issueId: issue.id },
      template,
    });
    void navigate({
      to: "/$workspace/document/$slugId",
      params: { workspace: workspace.urlKey, slugId: documentSlug({ id, title: "" }) },
    });
  };

  // Opens the copy once the server has numbered it; a rejection already shows a toast.
  const duplicate = async (withSubIssues: boolean) => {
    const copy = await duplicateIssue(workspace.id, issue.id, withSubIssues).catch(() => undefined);
    if (!copy) return;
    const copyIdentifier = issueIdentifier(key, copy.number);
    toast.success(`Duplicated as ${copyIdentifier}`, { description: copy.title });
    await navigate({
      to: "/$workspace/issue/$identifier",
      params: { workspace: workspace.urlKey, identifier: copyIdentifier },
    });
  };

  // One set of pickers, laid out as a sidebar list on wide screens and as chips under the title
  // on narrow ones.
  const properties = (variant: FieldVariant) => (
    <>
      <Field variant={variant} label="Status">
        <StatusPicker
          states={states}
          value={issue.stateId}
          onChange={(stateId) => update({ stateId })}
        >
          <FieldButton variant={variant} aria-label={`Status: ${state?.name ?? "None"}`}>
            <StateIcon state={state} states={states} />
            {state?.name ?? "Status"}
          </FieldButton>
        </StatusPicker>
      </Field>
      <Field variant={variant} label="Priority">
        <PriorityPicker value={issue.priority} onChange={(priority) => update({ priority })}>
          <FieldButton
            variant={variant}
            aria-label={`Priority: ${PRIORITIES[issue.priority].label}`}
          >
            <PriorityIcon level={issue.priority} className="text-muted-foreground" />
            {PRIORITIES[issue.priority].label}
          </FieldButton>
        </PriorityPicker>
      </Field>
      <Field variant={variant} label="Assignee">
        <AssigneePicker
          users={assignable}
          value={issue.assigneeId}
          onChange={(assigneeId) => update({ assigneeId })}
        >
          <FieldButton variant={variant} aria-label={`Assignee: ${assignee?.name ?? "None"}`}>
            {assignee ? (
              <UserAvatar
                id={assignee.id}
                name={assignee.name}
                image={assignee.image}
                className="size-4"
              />
            ) : (
              <UserRound className="size-3.5 text-muted-foreground" aria-hidden="true" />
            )}
            <span className={cn(!assignee && "text-muted-foreground")}>
              {assignee?.name ?? "Unassigned"}
            </span>
          </FieldButton>
        </AssigneePicker>
      </Field>
      <Field variant={variant} label="Labels">
        <LabelsPicker
          labels={labels}
          value={issueLabels.map((l) => l.id)}
          onChange={(ids) => void setIssueLabels(workspace.id, issue.id, ids)}
        >
          <FieldButton
            variant={variant}
            aria-label="Labels"
            className="h-auto min-h-7 flex-wrap py-1"
          >
            {issueLabels.length > 0 ? (
              issueLabels.map((l) => <LabelChip key={l.id} label={l} />)
            ) : (
              <>
                <Tag className="size-3.5 text-muted-foreground" aria-hidden="true" />
                <span className="text-muted-foreground">Add label</span>
              </>
            )}
          </FieldButton>
        </LabelsPicker>
      </Field>
      <Field variant={variant} label="Project">
        <ProjectPicker
          projects={allProjects.filter((p) => p.teamIds.includes(issue.teamId))}
          value={issue.projectId}
          onChange={(projectId) => update({ projectId })}
        >
          <FieldButton variant={variant} aria-label={`Project: ${project?.name ?? "None"}`}>
            {project ? (
              <ProjectIcon project={project} className="size-3.5" />
            ) : (
              <Box className="size-3.5 text-muted-foreground" aria-hidden="true" />
            )}
            <span className={cn("truncate", !project && "text-muted-foreground")}>
              {project?.name ?? "Add to project"}
            </span>
          </FieldButton>
        </ProjectPicker>
      </Field>
      {project && milestones.length > 0 && (
        <Field variant={variant} label="Milestone">
          <MilestonePicker
            milestones={milestones}
            value={issue.milestoneId}
            onChange={(milestoneId) => update({ milestoneId })}
          >
            <FieldButton variant={variant} aria-label={`Milestone: ${milestone?.name ?? "None"}`}>
              <Diamond className="size-3.5 text-muted-foreground" aria-hidden="true" />
              <span className={cn("truncate", !milestone && "text-muted-foreground")}>
                {milestone?.name ?? "Set milestone"}
              </span>
            </FieldButton>
          </MilestonePicker>
        </Field>
      )}
      {(team?.cyclesEnabled || cycle) && (
        <Field variant={variant} label="Cycle">
          <CyclePicker
            cycles={[...(teamCycles.current ? [teamCycles.current] : []), ...teamCycles.upcoming]}
            timeZone={team?.timeZone ?? "UTC"}
            value={issue.cycleId}
            onChange={(cycleId) => update({ cycleId })}
          >
            <FieldButton
              variant={variant}
              aria-label={`Cycle: ${cycle ? cycleName(cycle) : "None"}`}
            >
              <CycleIcon
                phase={cycle ? cyclePhase(cycle, teamCycles.today) : "none"}
                progress={cycle ? cycleElapsed(cycle, teamCycles.today) : 0}
              />
              <span className={cn("truncate", !cycle && "text-muted-foreground")}>
                {cycle ? cycleName(cycle) : "Add to cycle"}
              </span>
            </FieldButton>
          </CyclePicker>
        </Field>
      )}
      <Field variant={variant} label="Estimate">
        <EstimatePicker value={issue.estimate} onChange={(estimate) => update({ estimate })}>
          <FieldButton variant={variant} aria-label={`Estimate: ${issue.estimate ?? "None"}`}>
            {issue.estimate === null ? (
              <CircleDashed className="size-3.5 text-muted-foreground" aria-hidden="true" />
            ) : (
              <Triangle className="size-3 text-muted-foreground" aria-hidden="true" />
            )}
            <span className={cn(issue.estimate === null && "text-muted-foreground")}>
              {issue.estimate === null ? "No estimate" : `${issue.estimate} points`}
            </span>
          </FieldButton>
        </EstimatePicker>
      </Field>
      <Field variant={variant} label="Due date">
        <DueDatePicker value={issue.dueDate} onChange={(dueDate) => update({ dueDate })}>
          <FieldButton
            variant={variant}
            aria-label={`Due date: ${issue.dueDate ?? "None"}`}
            // An issue has an SLA or a due date, never both (IS13).
            disabled={Boolean(issue.slaBreachesAt)}
            title={issue.slaBreachesAt ? "Remove the SLA to set a due date" : undefined}
          >
            {issue.dueDate ? (
              <DueDate
                dueDate={issue.dueDate}
                done={Boolean(issue.completedAt || issue.canceledAt)}
                className="-ml-0.5"
              />
            ) : (
              <>
                <CalendarClock className="size-3.5 text-muted-foreground" aria-hidden="true" />
                <span className="text-muted-foreground">Set due date</span>
              </>
            )}
          </FieldButton>
        </DueDatePicker>
      </Field>
      {slaOn && (
        <Field variant={variant} label="SLA">
          <SlaPicker issue={issue}>
            <FieldButton variant={variant} aria-label="SLA">
              {issue.slaBreachesAt ? (
                <SlaBadge issue={issue} className="-ml-0.5" />
              ) : (
                <>
                  <Flame className="size-3.5 text-muted-foreground" aria-hidden="true" />
                  <span className="text-muted-foreground">Set SLA</span>
                </>
              )}
            </FieldButton>
          </SlaPicker>
        </Field>
      )}
      <Field variant={variant} label="Parent">
        <ParentPicker
          issues={teamIssues.filter((i) => i.id !== issue.id && i.parentId !== issue.id)}
          teamKey={key}
          value={issue.parentId}
          onChange={(parentId) => update({ parentId })}
        >
          <FieldButton
            variant={variant}
            aria-label={`Parent: ${parent ? issueIdentifier(key, parent.number) : "None"}`}
          >
            <span className={cn("truncate", !parent && "text-muted-foreground")}>
              {parent ? `${issueIdentifier(key, parent.number)} ${parent.title}` : "No parent"}
            </span>
          </FieldButton>
        </ParentPicker>
      </Field>
    </>
  );

  return (
    <>
      <PageHeader
        actions={
          <>
            <SubscribeButton target={{ kind: "issue", issueId: issue.id }} />
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  className="size-7 text-muted-foreground"
                  aria-label="Issue actions"
                >
                  <Ellipsis className="size-4" aria-hidden="true" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-56">
                <IssueCopyMenu copy={copy} title={issue.title} />
                <DropdownMenuItem className="text-[13px]" onSelect={() => void duplicate(false)}>
                  <CopyPlus aria-hidden="true" /> Duplicate
                </DropdownMenuItem>
                {subIssues.length > 0 && (
                  <DropdownMenuItem className="text-[13px]" onSelect={() => void duplicate(true)}>
                    <CopyPlus aria-hidden="true" /> Duplicate with sub-issues
                  </DropdownMenuItem>
                )}
                <DropdownMenuItem className="text-[13px]" onSelect={() => newDocument()}>
                  <FilePlus aria-hidden="true" /> Create document
                </DropdownMenuItem>
                {templates.length > 0 && (
                  <DropdownMenuSub>
                    <DropdownMenuSubTrigger className="text-[13px]">
                      <FilePlus aria-hidden="true" /> Create document from template
                    </DropdownMenuSubTrigger>
                    <DropdownMenuSubContent className="w-56">
                      {templates.map((t) => (
                        <DropdownMenuItem
                          key={t.id}
                          className="text-[13px]"
                          onSelect={() => newDocument(t)}
                        >
                          <span className="w-4 text-center" aria-hidden="true">
                            {t.icon ?? "·"}
                          </span>
                          <span className="truncate">{t.name}</span>
                        </DropdownMenuItem>
                      ))}
                    </DropdownMenuSubContent>
                  </DropdownMenuSub>
                )}
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  className="text-[13px]"
                  onSelect={async () => {
                    try {
                      await archiveIssue(workspace.id, issue.id);
                    } catch (e) {
                      toast.error(e instanceof Error ? e.message : "Couldn't archive");
                      return;
                    }
                    toast(`Archived ${identifier}`);
                    await navigate({
                      to: "/$workspace/team/$teamKey/$view",
                      params: { workspace: workspace.urlKey, teamKey: key, view: "all" },
                    });
                  }}
                >
                  <Archive aria-hidden="true" /> Archive issue
                </DropdownMenuItem>
                <DropdownMenuItem
                  variant="destructive"
                  className="text-[13px]"
                  onSelect={async () => {
                    await deleteIssue(workspace.id, issue.id);
                    toast(`Deleted ${identifier}`);
                    await navigate({
                      to: "/$workspace/team/$teamKey/$view",
                      params: { workspace: workspace.urlKey, teamKey: key, view: "all" },
                    });
                  }}
                >
                  <Trash2 aria-hidden="true" /> Delete issue
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </>
        }
      >
        {team && (
          <Link
            to="/$workspace/team/$teamKey/$view"
            params={{ workspace: workspace.urlKey, teamKey: team.key, view: "all" }}
            className="flex min-w-0 items-center gap-1.5 rounded px-1 py-0.5 hover:bg-accent"
          >
            <TeamIcon team={team} />
            <span className="truncate font-medium">{team.name}</span>
          </Link>
        )}
        <ChevronRight className="size-3.5 shrink-0 text-muted-foreground/60" aria-hidden="true" />
        {parent && (
          <>
            <Link
              to="/$workspace/issue/$identifier"
              params={{
                workspace: workspace.urlKey,
                identifier: issueIdentifier(key, parent.number),
              }}
              className="hidden truncate rounded px-1 py-0.5 text-muted-foreground hover:bg-accent sm:inline"
            >
              {issueIdentifier(key, parent.number)}
            </Link>
            <ChevronRight
              className="hidden size-3.5 shrink-0 text-muted-foreground/60 sm:block"
              aria-hidden="true"
            />
          </>
        )}
        <h1 className="shrink-0 text-muted-foreground">{identifier}</h1>
        <FavoriteButton target={{ kind: "issue", issueId: issue.id }} />
      </PageHeader>

      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto lg:flex-row lg:overflow-hidden">
        <div className="min-w-0 flex-1 lg:overflow-y-auto">
          <div className="mx-auto max-w-3xl px-5 py-8 md:px-10">
            {parent && (
              <Link
                to="/$workspace/issue/$identifier"
                params={{
                  workspace: workspace.urlKey,
                  identifier: issueIdentifier(key, parent.number),
                }}
                className="mb-3 inline-flex max-w-full items-center gap-1.5 rounded-md text-[12px] text-muted-foreground hover:text-foreground"
              >
                Sub-issue of
                <span className="truncate font-medium text-foreground/80">
                  {issueIdentifier(key, parent.number)} {parent.title}
                </span>
              </Link>
            )}
            <TitleEditor value={issue.title} onSave={(title) => update({ title })} />
            <section
              aria-label="Properties"
              className="mt-3 flex flex-wrap items-center gap-1.5 lg:hidden"
            >
              {properties("chips")}
            </section>
            <div className="mt-3 lg:hidden">
              <IssueRelations issue={issue} workspaceKey={workspace.urlKey} />
            </div>
            <LazyDescriptionEditor
              workspaceId={workspace.id}
              issueId={issue.id}
              viewerId={me.user.id}
              fallback={issue.description}
            />

            <section aria-labelledby="sub-issues" className="mt-10">
              <div className="mb-2 flex items-center gap-2">
                <h2 id="sub-issues" className="text-[13px] font-semibold">
                  Sub-issues
                </h2>
                {subIssues.length > 0 && (
                  <span className="text-[12px] text-muted-foreground tabular-nums">
                    {doneCount}/{subIssues.length}
                  </span>
                )}
                <Button
                  variant="ghost"
                  size="xs"
                  className="ml-auto text-[12px] text-muted-foreground"
                  aria-expanded={addingSub}
                  onClick={() => setAddingSub(true)}
                >
                  <Plus aria-hidden="true" /> Add sub-issue
                </Button>
              </div>
              {subIssues.length > 0 ? (
                <div className="overflow-hidden rounded-lg border [&>a:last-child]:border-b-0">
                  {subIssues.map((s) => (
                    <IssueRow
                      key={s.id}
                      issue={s}
                      lookups={lookups}
                      workspaceKey={workspace.urlKey}
                    />
                  ))}
                </div>
              ) : (
                !addingSub && (
                  <p className="rounded-lg border border-dashed px-4 py-3 text-[13px] text-muted-foreground">
                    Break this issue into smaller pieces of work.
                  </p>
                )
              )}
              {addingSub && (
                <div className="mt-2">
                  <SubIssueComposer parent={issue} onClose={() => setAddingSub(false)} />
                </div>
              )}
            </section>

            <ContainerDocuments
              workspaceId={workspace.id}
              workspaceKey={workspace.urlKey}
              place={{ container: "issue", issueId: issue.id }}
              teamIds={[issue.teamId]}
              canCreate
              hideWhenEmpty
              className="mt-10"
            />

            <section aria-labelledby="activity" className="mt-10 border-t pt-6">
              <h2 id="activity" className="mb-4 text-[13px] font-semibold">
                Activity
              </h2>
              <IssueActivity
                issue={issue}
                lookups={lookups}
                renderThread={(thread) => (
                  <LazyCommentThread
                    thread={thread}
                    workspaceId={workspace.id}
                    issueId={issue.id}
                    viewerId={me.user.id}
                  />
                )}
              />
              <div className="mt-5">
                <LazyCommentComposer workspaceId={workspace.id} issueId={issue.id} />
              </div>
            </section>
          </div>
        </div>

        <aside
          aria-label="Properties"
          className="hidden shrink-0 border-l bg-subtle/50 px-4 py-5 lg:block lg:w-72 lg:overflow-y-auto"
        >
          <div className="mb-4">
            <IssueCopyButtons copy={copy} />
          </div>
          <dl className="flex flex-col gap-1">{properties("list")}</dl>
          <div className="mt-5 border-t pt-4">
            <IssueRelations issue={issue} workspaceKey={workspace.urlKey} />
          </div>
        </aside>
      </div>
    </>
  );
}

function Property({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[5.5rem_1fr] items-start gap-2">
      <dt className="pt-1.5 text-[12px] text-muted-foreground">{label}</dt>
      <dd className="min-w-0">{children}</dd>
    </div>
  );
}

type FieldVariant = "list" | "chips";

function Field({
  variant,
  label,
  children,
}: {
  variant: FieldVariant;
  label: string;
  children: ReactNode;
}) {
  return variant === "list" ? <Property label={label}>{children}</Property> : children;
}

function FieldButton({
  variant,
  className,
  ...props
}: ComponentProps<"button"> & { variant: FieldVariant }) {
  if (variant === "list") return <PropertyButton className={className} {...props} />;
  return (
    <button
      type="button"
      className={cn(
        "flex h-7 max-w-full min-w-0 items-center gap-1.5 rounded-full border bg-background px-2.5 text-[12px] font-medium transition-colors outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring/50 data-[state=open]:bg-accent [&>span]:truncate",
        className?.replace(/\bh-auto\b|\bmin-h-7\b|\bpy-1\b/g, ""),
      )}
      {...props}
    />
  );
}

function PropertyButton({ className, children, ...props }: ComponentProps<"button">) {
  return (
    <button
      type="button"
      className={cn(
        "flex h-7 w-full min-w-0 items-center gap-2 rounded-md px-1.5 text-left text-[13px] font-medium transition-colors outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring/50 data-[state=open]:bg-accent",
        className,
      )}
      {...props}
    >
      {children}
    </button>
  );
}

function TitleEditor({ value, onSave }: { value: string; onSave: (v: string) => void }) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  const commit = () => {
    const parsed = issueTitleSchema.safeParse(draft);
    if (!parsed.success) {
      setDraft(value);
      return;
    }
    if (parsed.data !== value) onSave(parsed.data);
  };
  return (
    <textarea
      aria-label="Issue title"
      rows={1}
      value={draft}
      onChange={(e) => setDraft(e.target.value.replace(/\n/g, ""))}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          e.currentTarget.blur();
        }
        if (e.key === "Escape") {
          setDraft(value);
          requestAnimationFrame(() => (e.target as HTMLTextAreaElement).blur());
        }
      }}
      className="field-sizing-content w-full resize-none bg-transparent text-2xl font-semibold tracking-tight outline-none"
    />
  );
}
