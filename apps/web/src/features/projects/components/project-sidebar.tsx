/** The project page's right column: properties, milestones, progress and recent activity. */
import type { SyncedProject } from "@clyra/domain";
import { Link } from "@tanstack/react-router";
import { ChevronRight } from "lucide-react";
import { type ReactNode, useState } from "react";
import { type ProgressCounts, useMilestones } from "#/features/issues/index.ts";
import { useCurrentWorkspace } from "#/shared/lib/use-workspace.ts";
import { currentMilestone, MilestoneIcon } from "./milestones.tsx";
import { ProjectActivity } from "./project-activity.tsx";
import { DependencyRows, ProjectProperties } from "./project-properties.tsx";

export function ProjectSidebar({
  project,
  canEdit,
  progress,
  showActivity = true,
}: {
  project: SyncedProject;
  canEdit: boolean;
  progress: ProgressCounts & { byMilestone: Map<string, ProgressCounts> };
  /** Off on the Activity tab, which shows the whole feed already. */
  showActivity?: boolean;
}) {
  const workspace = useCurrentWorkspace();
  const milestones = useMilestones(project.id);
  const current = currentMilestone(milestones, progress.byMilestone);
  const ratio = progress.scope ? progress.completed / progress.scope : 0;
  return (
    <aside
      aria-label="Project details"
      className="flex shrink-0 flex-col gap-3 border-l bg-subtle/50 p-3 lg:w-80 lg:overflow-y-auto"
    >
      <Panel title="Properties">
        <dl className="flex flex-col gap-1">
          <ProjectProperties project={project} variant="rows" canEdit={canEdit} progress={ratio} />
          <DependencyRows project={project} canEdit={canEdit} />
        </dl>
      </Panel>

      <Panel title="Progress">
        <div className="grid grid-cols-3 gap-2 text-[12px]">
          <Stat label="Scope" value={progress.scope} tone="bg-muted-foreground/50" />
          <Stat label="Started" value={progress.started} tone="bg-amber-500" />
          <Stat label="Completed" value={progress.completed} tone="bg-violet-500" />
        </div>
        <div
          role="progressbar"
          aria-label="Completed"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(ratio * 100)}
          className="mt-3 flex h-1.5 overflow-hidden rounded-full bg-muted"
        >
          <span className="bg-violet-500" style={{ width: `${ratio * 100}%` }} />
          <span
            className="bg-amber-500"
            style={{
              width: `${progress.scope ? (progress.started / progress.scope) * 100 : 0}%`,
            }}
          />
        </div>
        <p className="mt-1.5 text-[12px] text-muted-foreground tabular-nums">
          {Math.round(ratio * 100)}% complete
        </p>
      </Panel>

      <Panel title="Milestones">
        {milestones.length === 0 ? (
          <p className="text-[12px] text-muted-foreground">
            Add milestones to organize work within your project and break it into more granular
            stages.
          </p>
        ) : (
          <ul className="flex flex-col gap-1">
            {milestones.map((m, i) => {
              const p = progress.byMilestone.get(m.id);
              const r = p?.scope ? p.completed / p.scope : 0;
              return (
                <li key={m.id}>
                  <Link
                    to="/$workspace/project/$projectId/issues"
                    params={{ workspace: workspace.urlKey, projectId: project.id }}
                    search={{ milestone: m.id }}
                    className="flex h-7 items-center gap-2 rounded-md px-1.5 text-[13px] hover:bg-accent"
                  >
                    <MilestoneIcon progress={r} current={i === current} />
                    <span className="truncate font-medium">{m.name}</span>
                    <span className="ml-auto text-[12px] text-muted-foreground tabular-nums">
                      {Math.round(r * 100)}% of {p?.scope ?? 0}
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
      </Panel>

      {showActivity && (
        <Panel
          title="Activity"
          action={
            <Link
              to="/$workspace/project/$projectId/activity"
              params={{ workspace: workspace.urlKey, projectId: project.id }}
              className="text-[12px] text-muted-foreground hover:text-foreground"
            >
              See all
            </Link>
          }
        >
          <ProjectActivity project={project} limit={4} />
        </Panel>
      )}
    </aside>
  );
}

const COLLAPSED_KEY = "clyra.projectPanels.collapsed";

function readCollapsed(): string[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(COLLAPSED_KEY) ?? "[]");
    return Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];
  } catch {
    return [];
  }
}

/** A collapsible panel; every panel starts open, and what you collapse stays so in this browser. */
function Panel({
  title,
  action,
  children,
}: {
  title: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(() => !readCollapsed().includes(title));
  const toggle = () => {
    const next = !open;
    setOpen(next);
    const rest = readCollapsed().filter((t) => t !== title);
    try {
      localStorage.setItem(COLLAPSED_KEY, JSON.stringify(next ? rest : [...rest, title]));
    } catch {
      // Storage may be full or blocked; the panel still toggles for this visit.
    }
  };
  const bodyId = `project-panel-${title.toLowerCase()}`;
  return (
    <section aria-label={title} className="rounded-lg border bg-background p-3 shadow-xs">
      <div className={open ? "mb-2 flex items-center" : "flex items-center"}>
        <h2>
          <button
            type="button"
            aria-expanded={open}
            aria-controls={bodyId}
            onClick={toggle}
            className="-ml-1 flex items-center gap-1 rounded px-1 text-[12px] font-medium text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50"
          >
            {title}
            <ChevronRight
              aria-hidden="true"
              className={`size-3.5 transition-transform ${open ? "rotate-90" : ""}`}
            />
          </button>
        </h2>
        {open && <div className="ml-auto">{action}</div>}
      </div>
      <div id={bodyId} hidden={!open}>
        {children}
      </div>
    </section>
  );
}

function Stat({ label, value, tone }: { label: string; value: number; tone: string }) {
  return (
    <div>
      <div className="flex items-center gap-1.5 text-muted-foreground">
        <span aria-hidden="true" className={`size-2 rounded-full ${tone}`} />
        {label}
      </div>
      <div className="mt-0.5 text-[15px] font-semibold tabular-nums">{value}</div>
    </div>
  );
}
