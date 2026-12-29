import { createIssueSchema, cycleName, newId, PRIORITIES, type SyncedIssue } from "@clyra/domain";
import { Button } from "@clyra/ui/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@clyra/ui/components/dropdown-menu";
import { toast } from "@clyra/ui/components/sonner";
import { cn } from "@clyra/ui/lib/utils";
import { CalendarClock, MoreHorizontal, Triangle } from "lucide-react";
import { type ComponentProps, type KeyboardEvent, useRef, useState } from "react";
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
import { orderedStates } from "../lib/view.ts";
import { StateIcon, TeamIcon } from "./bits.tsx";
import { CyclePicker } from "./cycle-bits.tsx";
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
import {
  AssigneeChipContent,
  CycleChipContent,
  DueDateChipContent,
  EstimateChipContent,
  LabelsChipContent,
  PriorityChipContent,
  ProjectChipContent,
} from "./property-chip-content.tsx";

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
  const optional = useOptionalChips();
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const titleRef = useRef<HTMLInputElement>(null);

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
            <PriorityChipContent priority={draft.priority} />
          </Chip>
        </PriorityPicker>
        <AssigneePicker
          users={assignable}
          value={draft.assigneeId}
          onChange={(id) => set({ assigneeId: id })}
        >
          <Chip aria-label={`Assignee: ${assignee?.name ?? "None"}`}>
            <AssigneeChipContent assignee={assignee} />
          </Chip>
        </AssigneePicker>
        <LabelsPicker
          labels={labels.filter((l) => l.teamId === null || labelTeams.includes(l.teamId))}
          value={draft.labelIds}
          onChange={(ids) => set({ labelIds: ids })}
        >
          <Chip aria-label="Labels">
            <LabelsChipContent labels={chosenLabels} />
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
            <ProjectChipContent project={project} truncate />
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
              <CycleChipContent cycle={cycle} today={teamCycles.today} />
            </Chip>
          </CyclePicker>
        )}
        <OptionalPropertyChips
          chips={optional}
          estimate={draft.estimate}
          dueDate={draft.dueDate}
          onEstimateChange={(v) => set({ estimate: v })}
          onDueDateChange={(d) => set({ dueDate: d })}
        />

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

type OptionalKey = "estimate" | "due";

/**
 * Estimate and due date start hidden behind the "more" menu. Picking one there shows its chip
 * and opens its picker once the menu has finished closing.
 */
function useOptionalChips() {
  const [extra, setExtra] = useState<Record<OptionalKey, boolean>>({
    estimate: false,
    due: false,
  });
  const estimateChip = useRef<HTMLButtonElement>(null);
  const dueChip = useRef<HTMLButtonElement>(null);
  // Set by the "more" menu; its picker opens once the menu has closed.
  const pending = useRef<OptionalKey | null>(null);
  const reveal = (key: OptionalKey) => {
    pending.current = key;
    setExtra((e) => ({ ...e, [key]: true }));
  };
  const onMenuCloseAutoFocus = (e: Event) => {
    const key = pending.current;
    if (!key) return;
    // Returning focus to the menu button would dismiss the picker as it opens.
    e.preventDefault();
    pending.current = null;
    (key === "due" ? dueChip : estimateChip).current?.click();
  };
  return { extra, estimateChip, dueChip, reveal, onMenuCloseAutoFocus };
}

function OptionalPropertyChips({
  chips,
  estimate,
  dueDate,
  onEstimateChange,
  onDueDateChange,
}: {
  chips: ReturnType<typeof useOptionalChips>;
  estimate: number | null;
  dueDate: string | null;
  onEstimateChange: (estimate: number | null) => void;
  onDueDateChange: (dueDate: string | null) => void;
}) {
  return (
    <>
      {(chips.extra.estimate || estimate !== null) && (
        <EstimatePicker value={estimate} onChange={onEstimateChange}>
          <Chip ref={chips.estimateChip} aria-label={`Estimate: ${estimate ?? "None"}`}>
            <EstimateChipContent estimate={estimate} />
          </Chip>
        </EstimatePicker>
      )}
      {(chips.extra.due || dueDate !== null) && (
        <DueDatePicker value={dueDate} onChange={onDueDateChange}>
          <Chip ref={chips.dueChip} aria-label={`Due date: ${dueDate ?? "None"}`}>
            <DueDateChipContent dueDate={dueDate} />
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
          onCloseAutoFocus={chips.onMenuCloseAutoFocus}
        >
          <DropdownMenuItem className="text-[13px]" onSelect={() => chips.reveal("due")}>
            <CalendarClock aria-hidden="true" /> Set due date
          </DropdownMenuItem>
          <DropdownMenuItem className="text-[13px]" onSelect={() => chips.reveal("estimate")}>
            <Triangle aria-hidden="true" /> Set estimate
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </>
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
