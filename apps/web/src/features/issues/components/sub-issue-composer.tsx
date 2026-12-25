import {
  createIssueSchema,
  cycleName,
  cyclePhase,
  newId,
  PRIORITIES,
  type SyncedIssue,
} from "@clyra/domain";
import { Button } from "@clyra/ui/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@clyra/ui/components/dropdown-menu";
import { toast } from "@clyra/ui/components/sonner";
import { cn } from "@clyra/ui/lib/utils";
import { Box, CalendarClock, MoreHorizontal, Tag, Triangle, UserRound } from "lucide-react";
import { type ComponentProps, type KeyboardEvent, useRef, useState } from "react";
import { PriorityIcon } from "#/shared/components/status-icon.tsx";
import { UserAvatar } from "#/shared/components/user-avatar.tsx";
import { useCycle, useTeamCycles } from "../data/cycles.ts";
import {
  useAssignableUsers,
  useLabels,
  useLabelTeamIds,
  useTeams,
  useUsers,
  useWorkflowStates,
} from "../data/hooks.ts";
import { createIssue } from "../data/mutations.ts";
import { useProjects } from "../data/project-hooks.ts";
import { issuesStore } from "../data/store.ts";
import { dueInfo } from "../lib/format.ts";
import { orderedStates } from "../lib/view.ts";
import { StateIcon, TeamIcon } from "./bits.tsx";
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

type Draft = {
  teamId: string;
  title: string;
  description: string;
  stateId: string | null;
  assigneeId: string | null;
  priority: number;
  estimate: number | null;
  labelIds: string[];
  dueDate: string | null;
  projectId: string | null;
  milestoneId: string | null;
  cycleId: string | null;
};

/**
 * What a new sub-issue of `parent` starts with, matching the server's defaults: its assignee and
 * priority, its project and milestone when the project is shared with `teamId`, and its cycle
 * when that's the same team and the cycle is still open.
 */
export function subIssueDefaults(parent: SyncedIssue, teamId = parent.teamId) {
  const s = issuesStore.state;
  const project = s.projects.find((p) => p.id === parent.projectId);
  const shared = Boolean(project?.teamIds.includes(teamId));
  const cycle = s.cycles.find((c) => c.id === parent.cycleId);
  return {
    teamId,
    assigneeId: parent.assigneeId,
    priority: parent.priority,
    projectId: shared ? parent.projectId : null,
    milestoneId: shared ? parent.milestoneId : null,
    cycleId: cycle && !cycle.completedAt && teamId === parent.teamId ? cycle.id : null,
  };
}

/**
 * Inline "add sub-issue" card under the parent's sub-issue list: title, description and
 * properties without leaving the page. It stays open after Create, ready for the next one.
 * New sub-issues start in the parent's team with its assignee and priority, its project (when
 * shared with the team) and its cycle (same team, while the cycle is open), like the server's
 * defaults; each shows as a chip that can be changed.
 */
export function SubIssueComposer({
  parent,
  onClose,
}: {
  parent: SyncedIssue;
  onClose: () => void;
}) {
  const workspaceId = parent.workspaceId;
  const fresh = (teamId: string): Draft => ({
    title: "",
    description: "",
    stateId: null,
    estimate: null,
    labelIds: [],
    dueDate: null,
    ...subIssueDefaults(parent, teamId),
  });
  const [draft, setDraft] = useState<Draft>(() => fresh(parent.teamId));
  const [extra, setExtra] = useState<{ estimate: boolean; due: boolean }>({
    estimate: false,
    due: false,
  });
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const titleRef = useRef<HTMLInputElement>(null);
  const estimateChip = useRef<HTMLButtonElement>(null);
  const dueChip = useRef<HTMLButtonElement>(null);

  const teams = useTeams(workspaceId);
  const users = useUsers(workspaceId);
  const labels = useLabels(workspaceId);
  const states = useWorkflowStates(draft.teamId);
  const labelTeams = useLabelTeamIds(draft.teamId);
  const team = teams.find((t) => t.id === draft.teamId);
  const state =
    states.find((s) => s.id === draft.stateId) ??
    orderedStates(states).find((s) => s.type === "unstarted" || s.type === "backlog");
  const assignee = users.find((u) => u.id === draft.assigneeId);
  const assignable = useAssignableUsers(workspaceId, draft.teamId);
  const chosenLabels = labels.filter((l) => draft.labelIds.includes(l.id));
  const projects = useProjects(workspaceId);
  const project = projects.find((p) => p.id === draft.projectId);
  const teamCycles = useTeamCycles(team);
  const cycle = useCycle(draft.cycleId);
  const set = (patch: Partial<Draft>) => setDraft((d) => ({ ...d, ...patch }));

  // Set by the "more" menu; its picker opens once the menu has closed.
  const pending = useRef<"estimate" | "due" | null>(null);
  /** Show an optional property's chip; its picker opens when the menu finishes closing. */
  const reveal = (key: "estimate" | "due") => {
    pending.current = key;
    setExtra((e) => ({ ...e, [key]: true }));
  };

  const submit = async () => {
    if (saving) return;
    const input = {
      id: newId(),
      teamId: draft.teamId,
      title: draft.title,
      description: draft.description.trim() ? draft.description : null,
      stateId: draft.stateId,
      assigneeId: draft.assigneeId,
      priority: draft.priority,
      estimate: draft.estimate,
      labelIds: draft.labelIds,
      parentId: parent.id,
      dueDate: draft.dueDate,
      projectId: draft.projectId,
      milestoneId: draft.milestoneId,
      cycleId: draft.cycleId,
    };
    const parsed = createIssueSchema.safeParse(input);
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? "Check the fields");
      titleRef.current?.focus();
      return;
    }
    setError(null);
    setSaving(true);
    try {
      await createIssue(workspaceId, parsed.data);
      // Ready for the next one: same team, assignee and status; text cleared.
      setDraft((d) => ({
        ...fresh(d.teamId),
        stateId: d.stateId,
        assigneeId: d.assigneeId,
        priority: d.priority,
        projectId: d.projectId,
        milestoneId: d.milestoneId,
        cycleId: d.cycleId,
      }));
      titleRef.current?.focus();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Couldn't create the sub-issue");
    } finally {
      setSaving(false);
    }
  };

  // Keys handled only in the text fields, so pickers keep their own Enter and Escape.
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      void submit();
    } else if (e.key === "Escape") {
      e.preventDefault();
      onClose();
    } else if (e.key === "Enter" && e.currentTarget === titleRef.current) {
      e.preventDefault();
      void submit();
    }
  };

  return (
    <section
      aria-label="New sub-issue"
      className="rounded-lg border bg-card text-card-foreground shadow-xs focus-within:border-ring/60"
    >
      <div className="flex items-center gap-2 px-3 pt-3">
        <StatusPicker
          states={states}
          value={state?.id ?? null}
          onChange={(id) => set({ stateId: id })}
        >
          <button
            type="button"
            aria-label={`Status: ${state?.name ?? "None"}`}
            className="flex size-5 shrink-0 items-center justify-center rounded hover:bg-accent"
          >
            <StateIcon state={state} states={states} />
          </button>
        </StatusPicker>
        <input
          ref={titleRef}
          // biome-ignore lint/a11y/noAutofocus: the card opens to type a title
          autoFocus
          aria-label="Sub-issue title"
          placeholder="Issue title"
          value={draft.title}
          onChange={(e) => set({ title: e.target.value })}
          onKeyDown={onKeyDown}
          className="min-w-0 flex-1 bg-transparent text-[14px] font-medium outline-none placeholder:text-muted-foreground/60"
        />
      </div>
      <textarea
        aria-label="Sub-issue description"
        placeholder="Add description…"
        rows={1}
        value={draft.description}
        onChange={(e) => set({ description: e.target.value })}
        onKeyDown={onKeyDown}
        className="field-sizing-content mt-1.5 block max-h-60 min-h-7 w-full resize-none bg-transparent px-3 text-[13px] leading-relaxed outline-none placeholder:text-muted-foreground/60"
      />
      {error && (
        <p role="alert" className="px-3 text-[12px] text-destructive">
          {error}
        </p>
      )}

      <div className="flex flex-wrap items-center gap-1.5 px-3 pt-1 pb-3">
        {team && (
          <TeamPicker
            teams={teams}
            value={draft.teamId}
            onChange={(id) => {
              const keepProject = projects
                .find((p) => p.id === draft.projectId)
                ?.teamIds.includes(id);
              set({
                teamId: id,
                stateId: null,
                labelIds: [],
                cycleId: null,
                ...(keepProject ? {} : { projectId: null, milestoneId: null }),
              });
            }}
          >
            <Chip aria-label={`Team: ${team.name}`}>
              <TeamIcon team={team} className="size-3.5 text-[8px]" />
              {team.key}
            </Chip>
          </TeamPicker>
        )}
        <PriorityPicker value={draft.priority as 0} onChange={(p) => set({ priority: p })}>
          <Chip aria-label={`Priority: ${PRIORITIES[draft.priority]?.label}`}>
            <PriorityIcon level={draft.priority as 0} className="text-muted-foreground" />
            {draft.priority === 0 ? "Priority" : PRIORITIES[draft.priority]?.label}
          </Chip>
        </PriorityPicker>
        <AssigneePicker
          users={assignable}
          value={draft.assigneeId}
          onChange={(id) => set({ assigneeId: id })}
        >
          <Chip aria-label={`Assignee: ${assignee?.name ?? "None"}`}>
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
          </Chip>
        </AssigneePicker>
        <LabelsPicker
          labels={labels.filter((l) => l.teamId === null || labelTeams.includes(l.teamId))}
          value={draft.labelIds}
          onChange={(ids) => set({ labelIds: ids })}
        >
          <Chip aria-label="Labels">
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
          </Chip>
        </LabelsPicker>
        <ProjectPicker
          projects={projects.filter((p) => p.teamIds.includes(draft.teamId))}
          value={draft.projectId}
          onChange={(id) =>
            set({
              projectId: id,
              milestoneId: id === draft.projectId ? draft.milestoneId : null,
            })
          }
        >
          <Chip aria-label={`Project: ${project?.name ?? "None"}`}>
            {project ? (
              <ProjectIcon project={project} className="size-3.5" />
            ) : (
              <Box className="size-3.5 text-muted-foreground" aria-hidden="true" />
            )}
            <span className="truncate">{project?.name ?? "Project"}</span>
          </Chip>
        </ProjectPicker>
        {team?.cyclesEnabled && (
          <CyclePicker
            cycles={[...(teamCycles.current ? [teamCycles.current] : []), ...teamCycles.upcoming]}
            timeZone={team.timeZone}
            value={draft.cycleId}
            onChange={(id) => set({ cycleId: id })}
          >
            <Chip aria-label={`Cycle: ${cycle ? cycleName(cycle) : "None"}`}>
              <CycleIcon phase={cycle ? cyclePhase(cycle, teamCycles.today) : "none"} />
              {cycle ? cycleName(cycle) : "Cycle"}
            </Chip>
          </CyclePicker>
        )}
        {(extra.estimate || draft.estimate !== null) && (
          <EstimatePicker value={draft.estimate} onChange={(v) => set({ estimate: v })}>
            <Chip ref={estimateChip} aria-label={`Estimate: ${draft.estimate ?? "None"}`}>
              <Triangle className="size-3 text-muted-foreground" aria-hidden="true" />
              {draft.estimate === null ? "Estimate" : `${draft.estimate} pts`}
            </Chip>
          </EstimatePicker>
        )}
        {(extra.due || draft.dueDate !== null) && (
          <DueDatePicker value={draft.dueDate} onChange={(d) => set({ dueDate: d })}>
            <Chip ref={dueChip} aria-label={`Due date: ${draft.dueDate ?? "None"}`}>
              <CalendarClock className="size-3.5 text-muted-foreground" aria-hidden="true" />
              {draft.dueDate ? dueInfo(draft.dueDate).label : "Due date"}
            </Chip>
          </DueDatePicker>
        )}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Chip aria-label="More properties" className="px-1.5">
              <MoreHorizontal className="size-3.5" aria-hidden="true" />
            </Chip>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            align="start"
            className="w-44"
            onCloseAutoFocus={(e) => {
              const key = pending.current;
              if (!key) return;
              // Returning focus to the menu button would dismiss the picker as it opens.
              e.preventDefault();
              pending.current = null;
              (key === "due" ? dueChip : estimateChip).current?.click();
            }}
          >
            <DropdownMenuItem className="text-[13px]" onSelect={() => reveal("due")}>
              <CalendarClock aria-hidden="true" /> Set due date
            </DropdownMenuItem>
            <DropdownMenuItem className="text-[13px]" onSelect={() => reveal("estimate")}>
              <Triangle aria-hidden="true" /> Set estimate
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>

        <div className="ml-auto flex items-center gap-1.5">
          <Button type="button" variant="ghost" size="xs" onClick={onClose}>
            Cancel
          </Button>
          <Button
            type="button"
            size="xs"
            disabled={saving || !draft.title.trim()}
            onClick={() => void submit()}
            title="Create (Enter)"
          >
            Create
          </Button>
        </div>
      </div>
    </section>
  );
}

function Chip({ className, children, ...props }: ComponentProps<"button">) {
  return (
    <button
      type="button"
      className={cn(
        "inline-flex h-6 max-w-44 items-center gap-1.5 truncate rounded-full border bg-background px-2 text-[12px] font-medium text-foreground/80 transition-colors outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring/50 data-[state=open]:bg-accent",
        className,
      )}
      {...props}
    >
      {children}
    </button>
  );
}
