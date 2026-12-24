/**
 * Settings → Projects → Statuses: the six fixed project statuses and what each means. Read-only
 * for now (D12); custom statuses need a schema change and come in a later batch.
 */
import { PROJECT_STATUSES, type ProjectStatus } from "@clyra/domain";
import { ProjectStatusIcon } from "#/features/issues/index.ts";
import { SettingsFrame } from "#/shared/components/settings-frame.tsx";

const MEANING: Record<ProjectStatus, string> = {
  backlog: "Ideas and proposals nobody has committed to yet.",
  planned: "Agreed on and scheduled, but work hasn't started.",
  started: "Being worked on. Progress comes from the project's issues.",
  paused: "On hold. Stays visible but drops out of active views.",
  completed: "Shipped. The project moves to the completed list.",
  canceled: "Stopped without finishing. Kept for history.",
};

export function ProjectStatusesPage() {
  return (
    <SettingsFrame
      title="Project statuses"
      description="Every project moves through these statuses. They're the same in every workspace for now."
    >
      <ul aria-label="Project statuses" className="divide-y rounded-lg border">
        {PROJECT_STATUSES.map((s, i) => (
          <li key={s.id} className="flex items-start gap-3 px-4 py-3 text-[13px]">
            <ProjectStatusIcon
              status={s.id}
              progress={(i + 1) / PROJECT_STATUSES.length}
              className="mt-0.5"
            />
            <div>
              <p className="font-medium">{s.label}</p>
              <p className="mt-0.5 text-[12px] text-muted-foreground">{MEANING[s.id]}</p>
            </div>
          </li>
        ))}
      </ul>
    </SettingsFrame>
  );
}
