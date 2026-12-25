import {
  type CreateIssueInput,
  createIssueSchema,
  cycleName,
  cyclePhase,
  issueIdentifier,
  newId,
  PRIORITIES,
} from "@clyra/domain";
import type { JSONContent } from "@clyra/richtext";
import { Button } from "@clyra/ui/components/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@clyra/ui/components/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@clyra/ui/components/dropdown-menu";
import { Kbd } from "@clyra/ui/components/kbd";
import { Label } from "@clyra/ui/components/label";
import { toast } from "@clyra/ui/components/sonner";
import { Switch } from "@clyra/ui/components/switch";
import { cn } from "@clyra/ui/lib/utils";
import { useStore } from "@tanstack/react-form";
import { useNavigate, useParams } from "@tanstack/react-router";
import { useSelector } from "@tanstack/react-store";
import {
  Box,
  CalendarClock,
  ChevronRight,
  Link2,
  Maximize2,
  Minimize2,
  Tag,
  Triangle,
  UserRound,
  X,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { PriorityIcon } from "#/shared/components/status-icon.tsx";
import { UserAvatar } from "#/shared/components/user-avatar.tsx";
import { FormAlert, toErrors, useAppForm } from "#/shared/form/index.ts";
import { useCurrentWorkspace } from "#/shared/lib/use-workspace.ts";
import { useCycle, useTeamCycles } from "../data/cycles.ts";
import {
  useActiveTeams,
  useAssignableUsers,
  useLabels,
  useUsers,
  useWorkflowStates,
} from "../data/hooks.ts";
import { createIssue } from "../data/mutations.ts";
import { useProjects } from "../data/project-hooks.ts";
import { issuesStore } from "../data/store.ts";
import { RichEditor, type RichEditorHandle } from "../editor/rich-editor.tsx";
import { dueInfo } from "../lib/format.ts";
import { orderedStates } from "../lib/view.ts";
import {
  type CreateIssueDefaults,
  closeCreateIssue,
  openCreateIssue,
  restartCreateIssue,
  useIssuesUi,
} from "../ui-store.ts";
import { Pill, StateIcon, TeamIcon } from "./bits.tsx";
import { CycleIcon, CyclePicker } from "./cycle-bits.tsx";
import {
  AssigneePicker,
  DueDatePicker,
  EstimatePicker,
  LabelsPicker,
  PriorityPicker,
  ProjectPicker,
  StatusPicker,
  TeamPicker,
} from "./pickers.tsx";
import { ProjectIcon } from "./project-bits.tsx";

function isTyping(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return (
    target.isContentEditable ||
    target.tagName === "INPUT" ||
    target.tagName === "TEXTAREA" ||
    target.tagName === "SELECT"
  );
}

/**
 * The create-issue dialog plus its global "c" shortcut. Mount once in the app shell; open it
 * from anywhere with `openCreateIssue(defaults)`.
 */
export function CreateIssueDialog() {
  const open = useIssuesUi((s) => s.create.open);
  const session = useIssuesUi((s) => s.create.session);
  const defaults = useIssuesUi((s) => s.create.defaults);
  const { teamKey } = useParams({ strict: false });
  const workspace = useCurrentWorkspace();
  const teams = useActiveTeams(workspace.id);
  const routeTeam = teams.find((t) => t.key.toLowerCase() === teamKey?.toLowerCase());

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "c" || e.metaKey || e.ctrlKey || e.altKey || e.repeat) return;
      if (isTyping(e.target) || document.querySelector("[role=dialog],[role=menu]")) return;
      e.preventDefault();
      openCreateIssue(routeTeam ? { teamId: routeTeam.id } : {});
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [routeTeam]);

  const teamId = defaults.teamId ?? routeTeam?.id ?? teams[0]?.id;
  const [expanded, setExpanded] = useState(false);

  return (
    <Dialog open={open} onOpenChange={(o) => !o && closeCreateIssue()}>
      <DialogContent
        showCloseButton={false}
        // Start in the title, even when a closing menu (comment actions) still holds focus.
        onOpenAutoFocus={(e) => {
          e.preventDefault();
          const title = (e.currentTarget as HTMLElement).querySelector<HTMLInputElement>(
            "input[aria-label='Issue title']",
          );
          requestAnimationFrame(() => title?.focus());
        }}
        className={cn(
          "translate-y-0 gap-0 overflow-hidden p-0",
          expanded
            ? "top-[4vh] flex h-[92vh] flex-col sm:max-w-[min(960px,94vw)]"
            : "top-[12%] sm:max-w-[640px]",
        )}
      >
        {teamId && (
          <CreateIssueForm
            key={session}
            workspaceId={workspace.id}
            workspaceKey={workspace.urlKey}
            defaults={{ ...defaults, teamId }}
            expanded={expanded}
            onExpandedChange={setExpanded}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function CreateIssueForm({
  workspaceId,
  workspaceKey,
  defaults,
  expanded,
  onExpandedChange,
}: {
  workspaceId: string;
  workspaceKey: string;
  defaults: CreateIssueDefaults & { teamId: string };
  expanded: boolean;
  onExpandedChange: (expanded: boolean) => void;
}) {
  const navigate = useNavigate();
  const teams = useActiveTeams(workspaceId);
  const users = useUsers(workspaceId);
  const labels = useLabels(workspaceId);
  const projects = useProjects(workspaceId);
  const createMore = useCreateMore();
  const [formError, setFormError] = useState<string | null>(null);
  const description = useRef<RichEditorHandle>(null);
  const [related, setRelated] = useState<string[]>(defaults.relatedIssueIds ?? []);

  // Computed once per mount: a new defaultValues object on every render would reset the form.
  const [initial] = useState<CreateIssueInput>(() => ({
    id: newId(),
    teamId: defaults.teamId,
    title: defaults.title ?? "",
    description: (defaults.description ?? "") as string | null,
    stateId: defaults.stateId ?? null,
    assigneeId: defaults.assigneeId ?? null,
    priority: defaults.priority ?? 0,
    estimate: defaults.estimate ?? null,
    labelIds: defaults.labelIds ?? [],
    parentId: defaults.parentId ?? null,
    dueDate: defaults.dueDate ?? null,
    projectId: defaults.projectId ?? null,
    milestoneId: defaults.projectId ? (defaults.milestoneId ?? null) : null,
    cycleId: defaults.cycleId ?? null,
  }));

  const form = useAppForm({
    defaultValues: initial,
    validators: { onSubmit: createIssueSchema },
    onSubmit: async ({ value }) => {
      setFormError(null);
      try {
        const doc = description.current?.isEmpty() ? null : description.current?.getJSON();
        const issue = await createIssue(
          workspaceId,
          { ...value, description: null, descriptionDoc: doc ?? null },
          related,
        );
        const key = teams.find((t) => t.id === issue.teamId)?.key ?? "?";
        const identifier = issueIdentifier(key, issue.number);
        toast.success(`Created ${identifier}`, {
          description: issue.title,
          action: {
            label: "View",
            onClick: () =>
              void navigate({
                to: "/$workspace/issue/$identifier",
                params: { workspace: workspaceKey, identifier },
              }),
          },
        });
        if (createMore.value) restartCreateIssue();
        else closeCreateIssue();
      } catch (e) {
        setFormError(e instanceof Error ? e.message : "Couldn't create the issue");
      }
    },
  });

  // ⌘/Ctrl+Enter submits from anywhere in the dialog, including after a picker closes and
  // focus lands outside the form.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        void form.handleSubmit();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [form]);

  const v = useStore(form.store, (s) => s.values);
  const assignable = useAssignableUsers(workspaceId, v.teamId);
  const states = useWorkflowStates(v.teamId);
  const team = teams.find((t) => t.id === v.teamId);
  const state =
    states.find((s) => s.id === v.stateId) ??
    orderedStates(states).find((s) => s.type === "unstarted" || s.type === "backlog");
  const assignee = users.find((u) => u.id === v.assigneeId);
  const chosenLabels = labels.filter((l) => v.labelIds.includes(l.id));
  const teamProjects = projects.filter((p) => p.teamIds.includes(v.teamId));
  const project = projects.find((p) => p.id === v.projectId);
  const teamCycles = useTeamCycles(team);
  const cycle = useCycle(v.cycleId);
  const parent = useSelector(issuesStore, (s) =>
    v.parentId ? s.issues.find((i) => i.id === v.parentId) : undefined,
  );
  const parentKey = parent && teams.find((t) => t.id === parent.teamId)?.key;
  const allIssues = useSelector(issuesStore, (s) => s.issues);
  const relatedIssues = related.flatMap((id) => {
    const issue = allIssues.find((i) => i.id === id);
    const key = issue && teams.find((t) => t.id === issue.teamId)?.key;
    return issue && key ? [{ issue, identifier: issueIdentifier(key, issue.number) }] : [];
  });

  return (
    <form
      noValidate
      className={cn(expanded && "flex min-h-0 flex-1 flex-col")}
      onSubmit={(e) => {
        e.preventDefault();
        void form.handleSubmit();
      }}
    >
      <div className="flex items-center gap-1.5 px-4 pt-4 text-[13px]">
        {team && (
          <TeamPicker
            teams={teams}
            value={v.teamId}
            onChange={(id) => {
              form.setFieldValue("teamId", id);
              form.setFieldValue("stateId", null);
              // Cycles belong to one team.
              form.setFieldValue("cycleId", null);
              // A project not shared with the new team can't hold the issue.
              const p = projects.find((x) => x.id === form.getFieldValue("projectId"));
              if (p && !p.teamIds.includes(id)) {
                form.setFieldValue("projectId", null);
                form.setFieldValue("milestoneId", null);
              }
            }}
          >
            <Button
              type="button"
              variant="outline"
              size="xs"
              className="h-6 gap-1.5 px-1.5 text-[12px] font-medium"
              aria-label={`Team: ${team.name}`}
            >
              <TeamIcon team={team} className="size-3.5 text-[8px]" />
              {team.key}
            </Button>
          </TeamPicker>
        )}
        <ChevronRight className="size-3.5 text-muted-foreground" aria-hidden="true" />
        <DialogTitle className="text-[13px] font-medium">New issue</DialogTitle>
        {parent && parentKey && (
          <span className="ml-1 truncate rounded-md bg-subtle px-1.5 py-0.5 text-[12px] text-muted-foreground">
            Sub-issue of {issueIdentifier(parentKey, parent.number)}
          </span>
        )}
        <DialogDescription className="sr-only">
          Give the issue a title, then set its properties.
        </DialogDescription>
        <div className="ml-auto flex items-center gap-0.5">
          <HeaderButton
            label={expanded ? "Collapse dialog" : "Expand dialog"}
            onClick={() => onExpandedChange(!expanded)}
          >
            {expanded ? <Minimize2 /> : <Maximize2 />}
          </HeaderButton>
          <HeaderButton label="Close" onClick={closeCreateIssue}>
            <X />
          </HeaderButton>
        </div>
      </div>

      <div className={cn("px-4 pt-3", expanded && "flex min-h-0 flex-1 flex-col")}>
        <form.Field name="title">
          {(f) => {
            const invalid = f.state.meta.isTouched && !f.state.meta.isValid;
            return (
              <>
                <input
                  // biome-ignore lint/a11y/noAutofocus: the dialog exists to type a title
                  autoFocus
                  aria-label="Issue title"
                  aria-invalid={invalid}
                  placeholder="Issue title"
                  value={f.state.value}
                  onChange={(e) => f.handleChange(e.target.value)}
                  onBlur={f.handleBlur}
                  className="w-full bg-transparent text-lg font-semibold tracking-tight outline-none placeholder:text-muted-foreground/60"
                />
                {invalid && (
                  <p role="alert" className="mt-1 text-xs text-destructive">
                    {toErrors(f.state.meta.errors)[0]?.message}
                  </p>
                )}
              </>
            );
          }}
        </form.Field>
        <div
          className={cn(
            "mt-2 overflow-y-auto",
            expanded ? "min-h-0 flex-1" : "max-h-[40vh] min-h-[88px]",
          )}
        >
          <RichEditor
            ref={description}
            content={defaults.descriptionDoc as JSONContent | undefined}
            canEdit
            workspaceId={workspaceId}
            label="Description"
            placeholder="Add description…"
            className="min-h-[88px] text-[14px] leading-relaxed"
          />
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-1.5 px-4 pb-3">
        <StatusPicker
          states={states}
          value={state?.id ?? null}
          onChange={(id) => form.setFieldValue("stateId", id)}
        >
          <Pill aria-label={`Status: ${state?.name ?? "None"}`}>
            <StateIcon state={state} states={states} />
            {state?.name ?? "Status"}
          </Pill>
        </StatusPicker>
        <PriorityPicker value={v.priority as 0} onChange={(p) => form.setFieldValue("priority", p)}>
          <Pill aria-label={`Priority: ${PRIORITIES[v.priority]?.label}`}>
            <PriorityIcon level={v.priority as 0} className="text-muted-foreground" />
            {v.priority === 0 ? "Priority" : PRIORITIES[v.priority]?.label}
          </Pill>
        </PriorityPicker>
        <AssigneePicker
          users={assignable}
          value={v.assigneeId}
          onChange={(id) => form.setFieldValue("assigneeId", id)}
        >
          <Pill aria-label={`Assignee: ${assignee?.name ?? "None"}`}>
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
            {assignee?.name ?? "Assignee"}
          </Pill>
        </AssigneePicker>
        <LabelsPicker
          labels={labels}
          value={v.labelIds}
          onChange={(ids) => form.setFieldValue("labelIds", ids)}
        >
          <Pill aria-label="Labels">
            {chosenLabels.length > 0 ? (
              <span className="flex -space-x-0.5">
                {chosenLabels.map((l) => (
                  <span
                    key={l.id}
                    aria-hidden="true"
                    className="size-2 rounded-full ring-1 ring-background"
                    style={{ backgroundColor: l.color }}
                  />
                ))}
              </span>
            ) : (
              <Tag className="size-3.5 text-muted-foreground" aria-hidden="true" />
            )}
            {chosenLabels.length === 0
              ? "Labels"
              : chosenLabels.length === 1
                ? chosenLabels[0]?.name
                : `${chosenLabels.length} labels`}
          </Pill>
        </LabelsPicker>
        <ProjectPicker
          projects={teamProjects}
          value={v.projectId ?? null}
          onChange={(id) => {
            form.setFieldValue("projectId", id);
            // A milestone belongs to its project.
            form.setFieldValue("milestoneId", null);
          }}
        >
          <Pill aria-label={`Project: ${project?.name ?? "None"}`}>
            {project ? (
              <ProjectIcon project={project} className="size-3.5" />
            ) : (
              <Box className="size-3.5 text-muted-foreground" aria-hidden="true" />
            )}
            {project?.name ?? "Project"}
          </Pill>
        </ProjectPicker>
        {team?.cyclesEnabled && (
          <CyclePicker
            cycles={[...(teamCycles.current ? [teamCycles.current] : []), ...teamCycles.upcoming]}
            timeZone={team.timeZone}
            value={v.cycleId ?? null}
            onChange={(id) => form.setFieldValue("cycleId", id)}
          >
            <Pill aria-label={`Cycle: ${cycle ? cycleName(cycle) : "None"}`}>
              <CycleIcon phase={cycle ? cyclePhase(cycle, teamCycles.today) : "none"} />
              {cycle ? cycleName(cycle) : "Cycle"}
            </Pill>
          </CyclePicker>
        )}
        <EstimatePicker value={v.estimate} onChange={(e) => form.setFieldValue("estimate", e)}>
          <Pill aria-label={`Estimate: ${v.estimate ?? "None"}`}>
            <Triangle className="size-3 text-muted-foreground" aria-hidden="true" />
            {v.estimate === null ? "Estimate" : `${v.estimate} pts`}
          </Pill>
        </EstimatePicker>
        <DueDatePicker value={v.dueDate} onChange={(d) => form.setFieldValue("dueDate", d)}>
          <Pill aria-label={`Due date: ${v.dueDate ?? "None"}`}>
            <CalendarClock className="size-3.5 text-muted-foreground" aria-hidden="true" />
            {v.dueDate ? dueInfo(v.dueDate).label : "Due date"}
          </Pill>
        </DueDatePicker>
        {relatedIssues.length > 0 && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Pill aria-label={`Related issues: ${relatedIssues.length}`}>
                <Link2 className="size-3.5 text-muted-foreground" aria-hidden="true" />
                {relatedIssues.length} related
              </Pill>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="w-72">
              {relatedIssues.map(({ issue, identifier }) => (
                <DropdownMenuItem
                  key={issue.id}
                  className="text-[13px]"
                  onSelect={() => setRelated((r) => r.filter((id) => id !== issue.id))}
                >
                  <span className="shrink-0 text-muted-foreground">{identifier}</span>
                  <span className="min-w-0 truncate">{issue.title}</span>
                  <X className="ml-auto" aria-label={`Remove ${identifier}`} />
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>

      {formError && (
        <div className="px-4 pb-3">
          <FormAlert message={formError} />
        </div>
      )}

      <div className="flex items-center justify-end gap-3 border-t bg-subtle/60 px-4 py-2.5">
        <div className="flex items-center gap-2 text-[13px] text-muted-foreground">
          <Switch
            id="create-more"
            checked={createMore.value}
            onCheckedChange={createMore.set}
            className="scale-90"
          />
          <Label htmlFor="create-more" className="cursor-pointer text-[13px] font-normal">
            Create more
          </Label>
        </div>
        <form.Subscribe selector={(s) => s.isSubmitting}>
          {(submitting) => (
            <Button type="submit" size="sm" className="h-8 gap-2" disabled={submitting}>
              Create issue
              <span className="hidden items-center gap-0.5 sm:flex">
                <Kbd className="h-4 min-w-4 bg-primary-foreground/20 px-1 text-[10px] text-primary-foreground">
                  ⌘
                </Kbd>
                <Kbd className="h-4 min-w-4 bg-primary-foreground/20 px-1 text-[10px] text-primary-foreground">
                  ↵
                </Kbd>
              </span>
            </Button>
          )}
        </form.Subscribe>
      </div>
    </form>
  );
}

function HeaderButton({
  label,
  onClick,
  children,
}: {
  label: string;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      className="flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground [&_svg]:size-4"
    >
      {children}
    </button>
  );
}

/** "Create more" survives the form remount between issues, so it lives outside the form. */
let createMoreValue = false;
function useCreateMore() {
  const [value, setValue] = useState(createMoreValue);
  return {
    value,
    set: (v: boolean) => {
      createMoreValue = v;
      setValue(v);
    },
  };
}
