import {
  type CreateProjectInput,
  createProjectSchema,
  type MilestoneInput,
  newId,
  type PlannedDate,
  PRIORITIES,
  PROJECT_STATUSES,
  type Priority,
} from "@clyra/domain";
import { Button } from "@clyra/ui/components/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@clyra/ui/components/dialog";
import { Kbd } from "@clyra/ui/components/kbd";
import { toast } from "@clyra/ui/components/sonner";
import { useStore } from "@tanstack/react-form";
import { useParams } from "@tanstack/react-router";
import {
  CalendarClock,
  CalendarPlus,
  ChevronRight,
  Diamond,
  Link2,
  Plus,
  Tag,
  UserRound,
  Users,
  X,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import {
  createProject,
  createProjectLabel,
  LazyRichEditor,
  Pill,
  PriorityPicker,
  ProjectIcon,
  ProjectStatusIcon,
  type RichEditorHandle,
  TeamIcon,
  useProjectLabels,
  useProjects,
  useTeams,
  useUsers,
} from "#/features/issues/index.ts";
import { PriorityIcon } from "#/shared/components/status-icon.tsx";
import { UserAvatar } from "#/shared/components/user-avatar.tsx";
import { FormAlert, toErrors, useAppForm } from "#/shared/form/index.ts";
import { useCurrentWorkspace } from "#/shared/lib/use-workspace.ts";
import { closeCreateProject, openCreateProject, useProjectsUi } from "../ui-store.ts";
import { ProjectIconPicker } from "./icon-picker.tsx";
import { formatPlanned, PlannedDatePicker } from "./planned-date-picker.tsx";
import {
  DependenciesPicker,
  LeadPicker,
  MembersPicker,
  ProjectLabelsPicker,
  ProjectStatusPicker,
  TeamsPicker,
} from "./project-pickers.tsx";

function isTyping(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return (
    target.isContentEditable ||
    target.tagName === "INPUT" ||
    target.tagName === "TEXTAREA" ||
    target.tagName === "SELECT"
  );
}

/** How long "N" waits for "P" in the N-then-P shortcut. */
const SEQUENCE_MS = 1000;

/**
 * The create-project dialog plus its "N then P" shortcut. Mount once in the app shell; open it
 * from anywhere with `openCreateProject(teamId)`.
 */
export function CreateProjectDialog() {
  const open = useProjectsUi((s) => s.create.open);
  const session = useProjectsUi((s) => s.create.session);
  const defaultTeamId = useProjectsUi((s) => s.create.teamId);
  const { teamKey } = useParams({ strict: false });
  const workspace = useCurrentWorkspace();
  const teams = useTeams(workspace.id);
  const routeTeam = teams.find((t) => t.key.toLowerCase() === teamKey?.toLowerCase());

  useEffect(() => {
    let pressedN = 0;
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || e.repeat) return;
      if (isTyping(e.target) || document.querySelector("[role=dialog],[role=menu]")) return;
      const key = e.key.toLowerCase();
      if (key === "n") pressedN = Date.now();
      else if (key === "p" && Date.now() - pressedN < SEQUENCE_MS) {
        e.preventDefault();
        pressedN = 0;
        openCreateProject(routeTeam?.id ?? null);
      } else pressedN = 0;
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [routeTeam]);

  const teamId = defaultTeamId ?? routeTeam?.id ?? teams[0]?.id;

  return (
    <Dialog open={open} onOpenChange={(o) => !o && closeCreateProject()}>
      <DialogContent
        showCloseButton={false}
        className="top-[8%] max-h-[84vh] translate-y-0 gap-0 overflow-hidden p-0 sm:max-w-[760px]"
      >
        {teamId && <CreateProjectForm key={session} workspaceId={workspace.id} teamId={teamId} />}
      </DialogContent>
    </Dialog>
  );
}

function CreateProjectForm({ workspaceId, teamId }: { workspaceId: string; teamId: string }) {
  const teams = useTeams(workspaceId);
  const users = useUsers(workspaceId);
  const labels = useProjectLabels(workspaceId);
  const projects = useProjects(workspaceId);
  const editor = useRef<RichEditorHandle>(null);
  const [formError, setFormError] = useState<string | null>(null);

  // Computed once per mount: a new defaultValues object on every render would reset the form.
  const [initial] = useState<CreateProjectInput>(() => ({
    id: newId(),
    name: "",
    summary: "",
    icon: null,
    color: null,
    status: "backlog",
    priority: 0,
    leadId: null,
    teamIds: [teamId],
    memberIds: [],
    labelIds: [],
    startDate: null,
    targetDate: null,
    description: null,
    milestones: [],
    blockedByIds: [],
  }));

  const form = useAppForm({
    defaultValues: initial,
    validators: { onSubmit: createProjectSchema },
    onSubmit: async ({ value, formApi }) => {
      setFormError(null);
      const description = editor.current?.isEmpty() ? null : (editor.current?.getJSON() ?? null);
      const saving = createProject(workspaceId, {
        ...value,
        summary: value.summary?.trim() || null,
        description: description as Record<string, unknown> | null,
      });
      // Wait briefly for the server so a taken name shows on the field; offline, the change is
      // queued and the dialog closes anyway (a later rejection still shows as a toast).
      const settled = await Promise.race([
        saving.then(
          () => "ok" as const,
          (e: unknown) => e,
        ),
        new Promise<"queued">((r) => setTimeout(() => r("queued"), 4000)),
      ]);
      if (settled === "ok" || settled === "queued") {
        toast.success(`Created ${value.name.trim()}`);
        closeCreateProject();
        return;
      }
      const err = settled as { message?: string; field?: string };
      if (err.field === "name")
        formApi.setFieldMeta("name", (m) => ({
          ...m,
          isTouched: true,
          errorMap: { ...m.errorMap, onSubmit: err.message },
        }));
      else setFormError(err.message ?? "Couldn't create the project");
    },
  });

  // ⌘/Ctrl+Enter submits from anywhere in the dialog.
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

  const values = useStore(form.store, (s) => s.values);
  // Defaults are set at mount; these only satisfy the schema's optional input type.
  const v = {
    ...values,
    status: values.status ?? "backlog",
    priority: values.priority ?? 0,
    teamIds: values.teamIds ?? [],
    memberIds: values.memberIds ?? [],
    labelIds: values.labelIds ?? [],
    milestones: values.milestones ?? [],
    blockedByIds: values.blockedByIds ?? [],
  };
  const startError = useStore(form.store, (s) => s.fieldMeta.startDate?.errors);
  const chosenTeams = teams.filter((t) => v.teamIds.includes(t.id));
  const status = PROJECT_STATUSES.find((s) => s.id === v.status) ?? PROJECT_STATUSES[0];
  const lead = users.find((u) => u.id === v.leadId);
  const members = users.filter((u) => v.memberIds.includes(u.id));
  const chosenLabels = labels.filter((l) => v.labelIds.includes(l.id));
  const blockers = projects.filter((p) => v.blockedByIds.includes(p.id));

  return (
    <form
      noValidate
      className="flex max-h-[84vh] flex-col"
      onSubmit={(e) => {
        e.preventDefault();
        void form.handleSubmit();
      }}
    >
      <div className="flex items-center gap-1.5 px-4 pt-4 text-[13px]">
        <TeamsPicker
          teams={teams}
          value={v.teamIds}
          onChange={(ids) => form.setFieldValue("teamIds", ids)}
        >
          <Button
            type="button"
            variant="outline"
            size="xs"
            className="h-6 gap-1.5 px-1.5 text-[12px] font-medium"
            aria-label={`Teams: ${chosenTeams.map((t) => t.name).join(", ")}`}
          >
            <span className="flex -space-x-1">
              {chosenTeams.slice(0, 3).map((t) => (
                <TeamIcon
                  key={t.id}
                  team={t}
                  className="size-3.5 text-[8px] ring-1 ring-background"
                />
              ))}
            </span>
            {chosenTeams.length === 1 ? chosenTeams[0]?.key : `${chosenTeams.length} teams`}
          </Button>
        </TeamsPicker>
        <ChevronRight className="size-3.5 text-muted-foreground" aria-hidden="true" />
        <DialogTitle className="text-[13px] font-medium">New project</DialogTitle>
        <DialogDescription className="sr-only">
          Name the project, then set its properties, description and milestones.
        </DialogDescription>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          className="ml-auto size-7 text-muted-foreground"
          aria-label="Close"
          onClick={closeCreateProject}
        >
          <X className="size-4" aria-hidden="true" />
        </Button>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="px-6 pt-5">
          <ProjectIconPicker
            icon={v.icon ?? null}
            color={v.color ?? null}
            onChange={(next) => {
              form.setFieldValue("icon", next.icon);
              form.setFieldValue("color", next.color);
            }}
          >
            <button
              type="button"
              aria-label="Project icon"
              className="flex size-10 items-center justify-center rounded-lg border bg-subtle shadow-xs transition-colors outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring/50"
            >
              <ProjectIcon
                project={{ icon: v.icon ?? null, color: v.color ?? null }}
                className="size-5 text-[18px]"
              />
            </button>
          </ProjectIconPicker>

          <form.Field name="name">
            {(f) => {
              const invalid = f.state.meta.isTouched && !f.state.meta.isValid;
              return (
                <>
                  <input
                    // biome-ignore lint/a11y/noAutofocus: the dialog exists to name a project
                    autoFocus
                    aria-label="Project name"
                    aria-invalid={invalid}
                    placeholder="Project name"
                    value={f.state.value}
                    onChange={(e) => f.handleChange(e.target.value)}
                    onBlur={f.handleBlur}
                    className="mt-4 w-full bg-transparent text-2xl font-semibold tracking-tight outline-none placeholder:text-muted-foreground/50"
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
          <form.Field name="summary">
            {(f) => (
              <input
                aria-label="Summary"
                placeholder="Add a short summary…"
                value={f.state.value ?? ""}
                onChange={(e) => f.handleChange(e.target.value)}
                maxLength={255}
                className="mt-1.5 w-full bg-transparent text-[15px] text-muted-foreground outline-none placeholder:text-muted-foreground/50"
              />
            )}
          </form.Field>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 px-6 pt-4">
          <ProjectStatusPicker value={v.status} onChange={(s) => form.setFieldValue("status", s)}>
            <Pill aria-label={`Status: ${status.label}`}>
              <ProjectStatusIcon status={v.status} />
              {status.label}
            </Pill>
          </ProjectStatusPicker>
          <PriorityPicker
            value={v.priority as Priority}
            onChange={(p) => form.setFieldValue("priority", p)}
          >
            <Pill aria-label={`Priority: ${PRIORITIES[v.priority as Priority]?.label}`}>
              <PriorityIcon level={v.priority as Priority} className="text-muted-foreground" />
              {PRIORITIES[v.priority as Priority]?.label}
            </Pill>
          </PriorityPicker>
          <LeadPicker
            users={users}
            value={v.leadId ?? null}
            onChange={(id) => form.setFieldValue("leadId", id)}
          >
            <Pill aria-label={`Lead: ${lead?.name ?? "None"}`}>
              {lead ? (
                <UserAvatar name={lead.name} image={lead.image} className="size-4" />
              ) : (
                <UserRound className="size-3.5 text-muted-foreground" aria-hidden="true" />
              )}
              {lead?.name ?? "Lead"}
            </Pill>
          </LeadPicker>
          <MembersPicker
            users={users}
            value={v.memberIds}
            onChange={(ids) => form.setFieldValue("memberIds", ids)}
          >
            <Pill aria-label="Members">
              {members.length ? (
                <span className="flex -space-x-1">
                  {members.slice(0, 3).map((u) => (
                    <UserAvatar
                      key={u.id}
                      name={u.name}
                      image={u.image}
                      className="size-4 ring-1 ring-background"
                    />
                  ))}
                </span>
              ) : (
                <Users className="size-3.5 text-muted-foreground" aria-hidden="true" />
              )}
              {members.length === 0
                ? "Members"
                : members.length === 1
                  ? members[0]?.name
                  : `${members.length} members`}
            </Pill>
          </MembersPicker>
          <PlannedDatePicker
            label="Start date"
            value={v.startDate ?? null}
            onChange={(d) => form.setFieldValue("startDate", d)}
          >
            <Pill aria-label={`Start date: ${formatPlanned(v.startDate) ?? "None"}`}>
              <CalendarPlus className="size-3.5 text-muted-foreground" aria-hidden="true" />
              {formatPlanned(v.startDate) ?? "Start"}
            </Pill>
          </PlannedDatePicker>
          <PlannedDatePicker
            label="Target date"
            value={v.targetDate ?? null}
            onChange={(d) => form.setFieldValue("targetDate", d)}
          >
            <Pill aria-label={`Target date: ${formatPlanned(v.targetDate) ?? "None"}`}>
              <CalendarClock className="size-3.5 text-muted-foreground" aria-hidden="true" />
              {formatPlanned(v.targetDate) ?? "Target"}
            </Pill>
          </PlannedDatePicker>
          <ProjectLabelsPicker
            labels={labels}
            value={v.labelIds}
            onChange={(ids) => form.setFieldValue("labelIds", ids)}
            onCreate={(name, color) => createProjectLabel(workspaceId, { name, color })}
          >
            <Pill aria-label="Labels">
              {chosenLabels.length ? (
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
          </ProjectLabelsPicker>
          <DependenciesPicker
            projects={projects}
            value={v.blockedByIds}
            onChange={(ids) => form.setFieldValue("blockedByIds", ids)}
          >
            <Pill aria-label="Dependencies">
              <Link2 className="size-3.5 text-muted-foreground" aria-hidden="true" />
              {blockers.length === 0
                ? "Dependencies"
                : blockers.length === 1
                  ? `Blocked by ${blockers[0]?.name}`
                  : `Blocked by ${blockers.length}`}
            </Pill>
          </DependenciesPicker>
        </div>
        {startError && startError.length > 0 && (
          <p role="alert" className="px-6 pt-2 text-xs text-destructive">
            {toErrors(startError)[0]?.message}
          </p>
        )}

        <div className="mx-6 mt-4 border-t pt-4">
          <LazyRichEditor
            ref={editor}
            canEdit
            workspaceId={workspaceId}
            label="Project description"
            placeholder="Write a description, a project brief, or collect ideas…"
            className="min-h-28 text-[14px]"
          />
        </div>

        <Milestones value={v.milestones} onChange={(ms) => form.setFieldValue("milestones", ms)} />
      </div>

      {formError && (
        <div className="px-4 pb-3">
          <FormAlert message={formError} />
        </div>
      )}

      <div className="flex items-center justify-end gap-2 border-t bg-subtle/60 px-4 py-2.5">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="h-8"
          onClick={closeCreateProject}
        >
          Cancel
        </Button>
        <form.Subscribe selector={(s) => s.isSubmitting}>
          {(submitting) => (
            <Button type="submit" size="sm" className="h-8 gap-2" disabled={submitting}>
              Create project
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

/** Milestones added with the project: a list plus an inline composer. */
function Milestones({
  value,
  onChange,
}: {
  value: MilestoneInput[];
  onChange: (milestones: MilestoneInput[]) => void;
}) {
  const [composing, setComposing] = useState(false);
  return (
    <section aria-label="Milestones" className="mx-6 mt-2 mb-5 rounded-lg border">
      <div className="flex h-10 items-center gap-2 px-3">
        <h3 className="text-[13px] font-medium">Milestones</h3>
        {value.length > 0 && (
          <span className="text-[12px] text-muted-foreground tabular-nums">{value.length}</span>
        )}
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          className="ml-auto size-7 text-muted-foreground"
          aria-label="Add milestone"
          onClick={() => setComposing(true)}
        >
          <Plus className="size-4" aria-hidden="true" />
        </Button>
      </div>
      {value.length > 0 && (
        <ul className="border-t">
          {value.map((m) => (
            <li key={m.id} className="group flex h-9 items-center gap-2 px-3 text-[13px]">
              <Diamond className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
              <span className="truncate font-medium">{m.name}</span>
              {m.description && (
                <span className="truncate text-muted-foreground">{m.description}</span>
              )}
              <span className="ml-auto shrink-0 text-[12px] text-muted-foreground">
                {formatPlanned(m.targetDate)}
              </span>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                className="size-6 text-muted-foreground opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
                aria-label={`Remove milestone ${m.name}`}
                onClick={() => onChange(value.filter((x) => x.id !== m.id))}
              >
                <X className="size-3.5" aria-hidden="true" />
              </Button>
            </li>
          ))}
        </ul>
      )}
      {composing ? (
        <MilestoneComposer
          onCancel={() => setComposing(false)}
          onAdd={(m) => onChange([...value, m])}
        />
      ) : (
        value.length === 0 && (
          <button
            type="button"
            onClick={() => setComposing(true)}
            className="flex h-9 w-full items-center gap-2 border-t px-3 text-left text-[13px] text-muted-foreground outline-none hover:bg-accent/50 focus-visible:bg-accent/50"
          >
            <Diamond className="size-3.5" aria-hidden="true" />
            Plan the project in stages with milestones
          </button>
        )
      )}
    </section>
  );
}

function MilestoneComposer({
  onAdd,
  onCancel,
}: {
  onAdd: (milestone: MilestoneInput) => void;
  onCancel: () => void;
}) {
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [targetDate, setTargetDate] = useState<PlannedDate | null>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const add = () => {
    if (!name.trim()) {
      nameRef.current?.focus();
      return;
    }
    onAdd({ id: newId(), name: name.trim(), description: description.trim() || null, targetDate });
    // Ready for the next one, like Linear.
    setName("");
    setDescription("");
    setTargetDate(null);
    nameRef.current?.focus();
  };
  return (
    <div className="border-t p-3">
      <div className="flex items-start gap-2">
        <Diamond className="mt-1.5 size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
        <div className="min-w-0 flex-1">
          <input
            ref={nameRef}
            // biome-ignore lint/a11y/noAutofocus: opened by the user to type a milestone
            autoFocus
            aria-label="Milestone name"
            placeholder="Milestone name"
            value={name}
            maxLength={80}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.metaKey && !e.ctrlKey) {
                e.preventDefault();
                add();
              } else if (e.key === "Escape") {
                e.stopPropagation();
                onCancel();
              }
            }}
            className="h-7 w-full bg-transparent text-[13px] font-medium outline-none placeholder:text-muted-foreground/60"
          />
          <input
            aria-label="Milestone description"
            placeholder="Add a description…"
            value={description}
            maxLength={2000}
            onChange={(e) => setDescription(e.target.value)}
            className="h-6 w-full bg-transparent text-[13px] text-muted-foreground outline-none placeholder:text-muted-foreground/60"
          />
        </div>
      </div>
      <div className="mt-2 flex items-center gap-2 pl-5.5">
        <PlannedDatePicker
          label="Milestone target date"
          value={targetDate}
          onChange={setTargetDate}
        >
          <Pill aria-label={`Milestone target date: ${formatPlanned(targetDate) ?? "None"}`}>
            <CalendarClock className="size-3.5 text-muted-foreground" aria-hidden="true" />
            {formatPlanned(targetDate) ?? "Target date"}
          </Pill>
        </PlannedDatePicker>
        <Button type="button" variant="ghost" size="sm" className="ml-auto h-7" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="button" size="sm" className="h-7" onClick={add} disabled={!name.trim()}>
          Add milestone
        </Button>
      </div>
    </div>
  );
}
