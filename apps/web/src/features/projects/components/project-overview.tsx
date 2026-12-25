/** The Overview tab: identity, properties, latest update, description and milestones. */
import { projectNameSchema, projectSummarySchema, type SyncedProject } from "@clyra/domain";
import { cn } from "@clyra/ui/lib/utils";
import { PenLine, Plus } from "lucide-react";
import { useEffect, useState } from "react";
import {
  ContainerDocuments,
  LazyProjectDescription,
  type ProgressCounts,
  ProjectIcon,
  updateProject,
  useProjectUpdates,
} from "#/features/issues/index.ts";
import { useCurrentWorkspace } from "#/shared/lib/use-workspace.ts";
import { ProjectIconPicker } from "./icon-picker.tsx";
import { MilestoneList } from "./milestones.tsx";
import { ProjectProperties } from "./project-properties.tsx";
import { UpdateCard, UpdateComposer } from "./project-update.tsx";

const ignore = () => {};

export function ProjectOverview({
  project,
  canEdit,
  canModerate,
  viewerId,
  progress,
}: {
  project: SyncedProject;
  canEdit: boolean;
  /** Workspace admins: may delete anyone's update. */
  canModerate: boolean;
  viewerId: string;
  progress: ProgressCounts & { byMilestone: Map<string, ProgressCounts> };
}) {
  const ws = project.workspaceId;
  const workspaceKey = useCurrentWorkspace().urlKey;
  const updates = useProjectUpdates(project.id);
  const latest = updates[0];
  const [composing, setComposing] = useState(false);
  const ratio = progress.scope ? progress.completed / progress.scope : 0;
  const update = (patch: Parameters<typeof updateProject>[2]) =>
    void updateProject(ws, project.id, patch).catch(ignore);

  return (
    <div className="mx-auto max-w-3xl px-5 py-8 md:px-10">
      <ProjectIconPicker
        icon={project.icon}
        color={project.color}
        onChange={(next) => update(next)}
      >
        <button
          type="button"
          aria-label="Change project icon"
          disabled={!canEdit}
          className="flex size-10 items-center justify-center rounded-lg border bg-subtle transition-colors hover:bg-accent disabled:pointer-events-none data-[state=open]:bg-accent"
        >
          <ProjectIcon project={project} className="size-5" />
        </button>
      </ProjectIconPicker>

      <InlineText
        label="Project name"
        value={project.name}
        readOnly={!canEdit}
        placeholder="Project name"
        className="mt-4 text-2xl font-semibold tracking-tight"
        validate={(v) => projectNameSchema.safeParse(v)}
        onSave={(name) => update({ name })}
      />
      <InlineText
        label="Summary"
        value={project.summary ?? ""}
        readOnly={!canEdit}
        placeholder="Add a short summary…"
        className="mt-1 text-[15px] text-muted-foreground"
        allowEmpty
        validate={(v) => projectSummarySchema.safeParse(v)}
        onSave={(summary) => update({ summary: summary || null })}
      />

      <section aria-label="Project properties" className="mt-4 flex flex-wrap items-center gap-1.5">
        <ProjectProperties project={project} variant="chips" canEdit={canEdit} progress={ratio} />
      </section>

      <section aria-label="Latest update" className="mt-6 flex flex-col gap-2">
        {composing ? (
          <UpdateComposer
            project={project}
            defaultHealth={latest?.health}
            onDone={() => setComposing(false)}
          />
        ) : (
          canEdit && (
            <button
              type="button"
              onClick={() => setComposing(true)}
              className={cn(
                "flex items-center justify-center gap-2 rounded-lg border text-[13px] font-medium text-muted-foreground transition-colors hover:bg-accent/50 hover:text-foreground",
                latest ? "h-9 border-dashed" : "h-16",
              )}
            >
              {latest ? (
                <Plus className="size-4" aria-hidden="true" />
              ) : (
                <PenLine className="size-4" aria-hidden="true" />
              )}
              {latest ? "New update" : "Write first project update"}
            </button>
          )
        )}
        {latest && (
          <UpdateCard
            project={project}
            update={latest}
            viewerId={viewerId}
            canDelete={canModerate}
          />
        )}
      </section>

      <section aria-labelledby="description-heading" className="mt-10">
        <h2 id="description-heading" className="mb-3 text-[13px] font-semibold">
          Description
        </h2>
        <LazyProjectDescription
          key={project.id}
          workspaceId={ws}
          projectId={project.id}
          fallback={project.description}
        />
      </section>

      <MilestoneList project={project} canEdit={canEdit} byMilestone={progress.byMilestone} />

      <ContainerDocuments
        workspaceId={ws}
        workspaceKey={workspaceKey}
        place={{ container: "project", projectId: project.id }}
        teamIds={project.teamIds}
        canCreate={canEdit}
        className="mt-10"
      />
    </div>
  );
}

/** A one-line text that saves on blur or Enter and reverts on Escape or invalid input. */
export function InlineText({
  label,
  value,
  placeholder,
  className,
  readOnly,
  allowEmpty,
  validate,
  onSave,
}: {
  label: string;
  value: string;
  placeholder: string;
  className?: string;
  readOnly?: boolean;
  allowEmpty?: boolean;
  validate: (v: string) => { success: true; data: string } | { success: false };
  onSave: (v: string) => void;
}) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  const commit = () => {
    const parsed = validate(draft);
    if (!parsed.success || (!allowEmpty && !parsed.data)) {
      setDraft(value);
      return;
    }
    if (parsed.data !== value) onSave(parsed.data);
  };
  return (
    <textarea
      aria-label={label}
      rows={1}
      readOnly={readOnly}
      value={draft}
      placeholder={placeholder}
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
      className={cn(
        "field-sizing-content block w-full resize-none bg-transparent outline-none placeholder:text-muted-foreground/50",
        className,
      )}
    />
  );
}
