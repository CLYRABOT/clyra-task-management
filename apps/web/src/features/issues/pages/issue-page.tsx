import { issueIdentifier, issueTitleSchema, PRIORITIES, type SyncedIssue } from "@clyra/domain";
import { Button } from "@clyra/ui/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@clyra/ui/components/dropdown-menu";
import { toast } from "@clyra/ui/components/sonner";
import { cn } from "@clyra/ui/lib/utils";
import { Link, useNavigate } from "@tanstack/react-router";
import {
  CalendarClock,
  ChevronRight,
  CircleDashed,
  Ellipsis,
  FileQuestion,
  Link2,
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
import { useCurrentWorkspace } from "#/shared/lib/use-workspace.ts";
import { DueDate, LabelChip, StateIcon, TeamIcon } from "../components/bits.tsx";
import { EmptyState } from "../components/empty-state.tsx";
import { IssueRow } from "../components/issue-card.tsx";
import {
  AssigneePicker,
  DueDatePicker,
  EstimatePicker,
  LabelsPicker,
  ParentPicker,
  PriorityPicker,
  StatusPicker,
} from "../components/pickers.tsx";
import {
  useIssue,
  useIssueByIdentifier,
  useIssueLabels,
  useIssues,
  useLabels,
  useSubIssues,
  useTeam,
  useUsers,
  useWorkflowStates,
} from "../data/hooks.ts";
import { deleteIssue, setIssueLabels, updateIssue } from "../data/mutations.ts";
import { relativeTime } from "../lib/format.ts";
import { useIssueLookups } from "../lib/lookups.ts";
import { openCreateIssue } from "../ui-store.ts";

export function IssuePage({ identifier }: { identifier: string }) {
  const workspace = useCurrentWorkspace();
  const issue = useIssueByIdentifier(workspace.id, identifier);
  if (!issue) {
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

function IssueDetail({ issue }: { issue: SyncedIssue }) {
  const workspace = useCurrentWorkspace();
  const navigate = useNavigate();
  const team = useTeam(issue.teamId);
  const states = useWorkflowStates(issue.teamId);
  const users = useUsers(workspace.id);
  const labels = useLabels(workspace.id);
  const issueLabels = useIssueLabels(issue.id);
  const subIssues = useSubIssues(issue.id);
  const parent = useIssue(issue.parentId);
  const teamIssues = useIssues({ workspaceId: workspace.id, teamId: issue.teamId });
  const lookups = useIssueLookups(workspace.id);
  const key = team?.key ?? "?";
  const identifier = issueIdentifier(key, issue.number);
  const state = states.find((s) => s.id === issue.stateId);
  const assignee = users.find((u) => u.id === issue.assigneeId);
  const creator = users.find((u) => u.id === issue.creatorId);
  const update = (patch: Parameters<typeof updateIssue>[2]) =>
    void updateIssue(workspace.id, issue.id, patch);

  const doneCount = subIssues.filter((i) => i.completedAt).length;

  return (
    <>
      <PageHeader
        actions={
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
            <DropdownMenuContent align="end" className="w-48">
              <DropdownMenuItem
                className="text-[13px]"
                onSelect={() => {
                  void navigator.clipboard?.writeText(window.location.href);
                  toast("Link copied");
                }}
              >
                <Link2 aria-hidden="true" /> Copy link
              </DropdownMenuItem>
              <DropdownMenuSeparator />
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
        <h1 className="truncate text-muted-foreground">{identifier}</h1>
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
            <DescriptionEditor
              value={issue.description ?? ""}
              onSave={(description) =>
                update({ description: description.trim() ? description : null })
              }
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
                  onClick={() => openCreateIssue({ teamId: issue.teamId, parentId: issue.id })}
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
                <p className="rounded-lg border border-dashed px-4 py-3 text-[13px] text-muted-foreground">
                  Break this issue into smaller pieces of work.
                </p>
              )}
            </section>

            <section aria-labelledby="activity" className="mt-10 border-t pt-6">
              <h2 id="activity" className="mb-4 text-[13px] font-semibold">
                Activity
              </h2>
              <ol className="flex flex-col gap-3 text-[13px] text-muted-foreground">
                <li className="flex items-center gap-2">
                  <UserAvatar name={creator?.name ?? "Someone"} image={creator?.image} />
                  <span>
                    <span className="font-medium text-foreground">
                      {creator?.name ?? "Someone"}
                    </span>{" "}
                    created the issue
                  </span>
                  <span aria-hidden="true">·</span>
                  <time dateTime={issue.createdAt}>{relativeTime(issue.createdAt)}</time>
                </li>
                {issue.updatedAt !== issue.createdAt && (
                  <li className="flex items-center gap-2 pl-0.5">
                    <span className="flex size-4 items-center justify-center">
                      <span className="size-1.5 rounded-full bg-muted-foreground/50" />
                    </span>
                    <span>Last updated</span>
                    <span aria-hidden="true">·</span>
                    <time dateTime={issue.updatedAt}>{relativeTime(issue.updatedAt)}</time>
                  </li>
                )}
              </ol>
              <p className="mt-6 rounded-lg bg-subtle px-4 py-3 text-[12px] text-muted-foreground">
                Comments and the full history arrive with the sync engine.
              </p>
            </section>
          </div>
        </div>

        <aside
          aria-label="Properties"
          className="shrink-0 border-t bg-subtle/50 px-4 py-5 lg:w-72 lg:overflow-y-auto lg:border-t-0 lg:border-l"
        >
          <dl className="flex flex-col gap-1">
            <Property label="Status">
              <StatusPicker
                states={states}
                value={issue.stateId}
                onChange={(stateId) => update({ stateId })}
              >
                <PropertyButton aria-label={`Status: ${state?.name ?? "None"}`}>
                  <StateIcon state={state} states={states} />
                  {state?.name ?? "Status"}
                </PropertyButton>
              </StatusPicker>
            </Property>
            <Property label="Priority">
              <PriorityPicker value={issue.priority} onChange={(priority) => update({ priority })}>
                <PropertyButton aria-label={`Priority: ${PRIORITIES[issue.priority].label}`}>
                  <PriorityIcon level={issue.priority} className="text-muted-foreground" />
                  {PRIORITIES[issue.priority].label}
                </PropertyButton>
              </PriorityPicker>
            </Property>
            <Property label="Assignee">
              <AssigneePicker
                users={users}
                value={issue.assigneeId}
                onChange={(assigneeId) => update({ assigneeId })}
              >
                <PropertyButton aria-label={`Assignee: ${assignee?.name ?? "None"}`}>
                  {assignee ? (
                    <UserAvatar name={assignee.name} image={assignee.image} className="size-4" />
                  ) : (
                    <UserRound className="size-3.5 text-muted-foreground" aria-hidden="true" />
                  )}
                  <span className={cn(!assignee && "text-muted-foreground")}>
                    {assignee?.name ?? "Unassigned"}
                  </span>
                </PropertyButton>
              </AssigneePicker>
            </Property>
            <Property label="Labels">
              <LabelsPicker
                labels={labels}
                value={issueLabels.map((l) => l.id)}
                onChange={(ids) => void setIssueLabels(workspace.id, issue.id, ids)}
              >
                <PropertyButton aria-label="Labels" className="h-auto min-h-7 flex-wrap py-1">
                  {issueLabels.length > 0 ? (
                    issueLabels.map((l) => <LabelChip key={l.id} label={l} />)
                  ) : (
                    <>
                      <Tag className="size-3.5 text-muted-foreground" aria-hidden="true" />
                      <span className="text-muted-foreground">Add label</span>
                    </>
                  )}
                </PropertyButton>
              </LabelsPicker>
            </Property>
            <Property label="Estimate">
              <EstimatePicker value={issue.estimate} onChange={(estimate) => update({ estimate })}>
                <PropertyButton aria-label={`Estimate: ${issue.estimate ?? "None"}`}>
                  {issue.estimate === null ? (
                    <CircleDashed className="size-3.5 text-muted-foreground" aria-hidden="true" />
                  ) : (
                    <Triangle className="size-3 text-muted-foreground" aria-hidden="true" />
                  )}
                  <span className={cn(issue.estimate === null && "text-muted-foreground")}>
                    {issue.estimate === null ? "No estimate" : `${issue.estimate} points`}
                  </span>
                </PropertyButton>
              </EstimatePicker>
            </Property>
            <Property label="Due date">
              <DueDatePicker value={issue.dueDate} onChange={(dueDate) => update({ dueDate })}>
                <PropertyButton aria-label={`Due date: ${issue.dueDate ?? "None"}`}>
                  {issue.dueDate ? (
                    <DueDate
                      dueDate={issue.dueDate}
                      done={Boolean(issue.completedAt || issue.canceledAt)}
                      className="-ml-0.5"
                    />
                  ) : (
                    <>
                      <CalendarClock
                        className="size-3.5 text-muted-foreground"
                        aria-hidden="true"
                      />
                      <span className="text-muted-foreground">Set due date</span>
                    </>
                  )}
                </PropertyButton>
              </DueDatePicker>
            </Property>
            <Property label="Parent">
              <ParentPicker
                issues={teamIssues.filter((i) => i.id !== issue.id && i.parentId !== issue.id)}
                teamKey={key}
                value={issue.parentId}
                onChange={(parentId) => update({ parentId })}
              >
                <PropertyButton
                  aria-label={`Parent: ${parent ? issueIdentifier(key, parent.number) : "None"}`}
                >
                  <span className={cn("truncate", !parent && "text-muted-foreground")}>
                    {parent
                      ? `${issueIdentifier(key, parent.number)} ${parent.title}`
                      : "No parent"}
                  </span>
                </PropertyButton>
              </ParentPicker>
            </Property>
          </dl>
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

function DescriptionEditor({ value, onSave }: { value: string; onSave: (v: string) => void }) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  return (
    <textarea
      aria-label="Description"
      placeholder="Add description…"
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => draft !== value && onSave(draft)}
      className="field-sizing-content mt-3 min-h-24 w-full resize-none bg-transparent text-[14px] leading-relaxed text-foreground/90 outline-none placeholder:text-muted-foreground/60"
    />
  );
}
