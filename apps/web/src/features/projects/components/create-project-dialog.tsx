import type { MilestoneInput } from "@clyra/domain";
import { Button } from "@clyra/ui/components/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@clyra/ui/components/dialog";
import { Kbd } from "@clyra/ui/components/kbd";
import { useStore } from "@tanstack/react-form";
import { useParams } from "@tanstack/react-router";
import { ChevronRight, Diamond, Plus, X } from "lucide-react";
import { useState } from "react";
import {
  LazyRichEditor,
  ProjectIcon,
  useActiveTeams,
  useProjectLabels,
  useProjects,
  useUsers,
} from "#/features/issues/index.ts";
import { FormAlert, toErrors } from "#/shared/form/index.ts";
import { useShortcut } from "#/shared/lib/shortcuts.ts";
import { useCurrentWorkspace } from "#/shared/lib/use-workspace.ts";
import { closeCreateProject, openCreateProject, useProjectsUi } from "../ui-store.ts";
import { PropertyPills, TeamsField } from "./create-project-fields.tsx";
import { ProjectIconPicker } from "./icon-picker.tsx";
import { MilestoneComposer } from "./milestone-composer.tsx";
import { formatPlanned } from "./planned-date-picker.tsx";
import {
  type CreateProjectFormApi,
  useCreateProjectForm,
  withDefaults,
} from "./use-create-project-form.ts";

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
  const teams = useActiveTeams(workspace.id);
  const routeTeam = teams.find((t) => t.key.toLowerCase() === teamKey?.toLowerCase());

  useShortcut({ id: "new-project", keys: "n p", label: "New project", group: "Create" }, () =>
    openCreateProject(routeTeam?.id ?? null),
  );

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
  const teams = useActiveTeams(workspaceId);
  const users = useUsers(workspaceId);
  const labels = useProjectLabels(workspaceId);
  const projects = useProjects(workspaceId);
  const { form, editor, formError } = useCreateProjectForm(workspaceId, teamId);
  const v = withDefaults(useStore(form.store, (s) => s.values));
  const startError = useStore(form.store, (s) => s.fieldMeta.startDate?.errors);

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
        <TeamsField
          teams={teams}
          value={v.teamIds}
          onChange={(ids) => form.setFieldValue("teamIds", ids)}
        />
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
            icon={v.icon}
            color={v.color}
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
                project={{ icon: v.icon, color: v.color }}
                className="size-5 text-[18px]"
              />
            </button>
          </ProjectIconPicker>
          <NameFields form={form} />
        </div>

        <PropertyPills
          form={form}
          v={v}
          workspaceId={workspaceId}
          users={users}
          labels={labels}
          projects={projects}
        />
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

function NameFields({ form }: { form: CreateProjectFormApi }) {
  return (
    <>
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
    </>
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
