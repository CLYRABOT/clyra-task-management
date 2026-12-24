/**
 * A project's activity: property, milestone and dependency changes (project_history) merged with
 * its updates, oldest first like an issue's feed.
 */
import {
  type DateResolution,
  PRIORITIES,
  PROJECT_STATUSES,
  type Priority,
  type ProjectHistoryEntry,
  type ProjectStatus,
  type SyncedProject,
  type SyncedProjectUpdate,
} from "@clyra/domain";
import { Box, CalendarClock, Diamond, Link2, Pencil, Tag, UserRound, Users } from "lucide-react";
import { type ReactNode, useMemo } from "react";
import {
  relativeTime,
  useMilestones,
  useProjectDependencies,
  useProjectHistory,
  useProjectLabels,
  useProjects,
  useProjectUpdates,
  useTeams,
  useUsers,
} from "#/features/issues/index.ts";
import { HealthIcon, healthLabel } from "./health.tsx";
import { formatPlanned } from "./planned-date-picker.tsx";

type Line = { key: string; at: string; actorId: string | null; icon: ReactNode; text: ReactNode };
type Planned = { date: string; resolution: DateResolution } | null;

const icon = (I: typeof Box) => <I className="size-3.5" aria-hidden="true" />;
const B = ({ children }: { children: ReactNode }) => (
  <span className="font-medium text-foreground">{children}</span>
);

function list(items: string[]): string {
  if (items.length <= 1) return items.join("");
  return `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;
}

/** Ids added and removed between two id lists. */
function diff(from: unknown, to: unknown) {
  const a = (from as string[] | null) ?? [];
  const b = (to as string[] | null) ?? [];
  return { added: b.filter((x) => !a.includes(x)), removed: a.filter((x) => !b.includes(x)) };
}

function useNames(workspaceId: string) {
  const users = useUsers(workspaceId);
  const teams = useTeams(workspaceId);
  const labels = useProjectLabels(workspaceId);
  const projects = useProjects(workspaceId);
  return useMemo(() => {
    const user = new Map(users.map((u) => [u.id, u.name]));
    const team = new Map(teams.map((t) => [t.id, t.name]));
    const label = new Map(labels.map((l) => [l.id, l.name]));
    const project = new Map(projects.map((p) => [p.id, p.name]));
    return {
      user: (id: unknown) => user.get(String(id)) ?? "Someone",
      // Ids the viewer can't resolve (a private team, a hidden or deleted project) stay vague.
      team: (id: string) => team.get(id) ?? "a private team",
      label: (id: string) => label.get(id) ?? "a deleted label",
      project: (id: unknown) => project.get(String(id)) ?? "another project",
    };
  }, [users, teams, labels, projects]);
}

type Names = ReturnType<typeof useNames>;

function describe(e: ProjectHistoryEntry, n: Names): Omit<Line, "at" | "actorId">[] {
  const out: Omit<Line, "at" | "actorId">[] = [];
  const add = (key: string, i: ReactNode, text: ReactNode) =>
    out.push({ key: `${e.id}:${key}`, icon: i, text });
  const c = e.changes;
  switch (e.kind) {
    case "created":
      add("created", icon(Box), "created the project");
      break;
    case "milestone_created":
      add(
        "m",
        icon(Diamond),
        <>
          added milestone <B>{String(c.milestone?.to)}</B>
        </>,
      );
      break;
    case "milestone_deleted":
      add(
        "m",
        icon(Diamond),
        <>
          removed milestone <B>{String(c.milestone?.from)}</B>
        </>,
      );
      break;
    case "milestone_updated": {
      if (c.name)
        add(
          "name",
          icon(Diamond),
          <>
            renamed milestone <B>{String(c.name.from)}</B> to <B>{String(c.name.to)}</B>
          </>,
        );
      if (c.targetDate) {
        const to = formatPlanned(c.targetDate.to as Planned);
        add(
          "date",
          icon(CalendarClock),
          to ? (
            <>
              set the target date of <B>{String(c.milestone?.to)}</B> to <B>{to}</B>
            </>
          ) : (
            <>
              removed the target date of <B>{String(c.milestone?.to)}</B>
            </>
          ),
        );
      }
      break;
    }
    case "dependency_added":
    case "dependency_removed": {
      const removed = e.kind === "dependency_removed";
      const ch = c.blockedById ?? c.blockingId;
      const other = n.project(removed ? ch?.from : ch?.to);
      const verb = c.blockedById ? "blocked by" : "blocking";
      add(
        "dep",
        icon(Link2),
        removed ? (
          <>
            removed {verb} <B>{other}</B>
          </>
        ) : (
          <>
            marked as {verb} <B>{other}</B>
          </>
        ),
      );
      break;
    }
    case "updated": {
      if (c.name)
        add(
          "name",
          icon(Pencil),
          <>
            renamed the project to <B>{String(c.name.to)}</B>
          </>,
        );
      if (c.summary) add("summary", icon(Pencil), "changed the summary");
      if (c.icon || c.color) add("icon", icon(Pencil), "changed the icon");
      if (c.status) {
        const s = PROJECT_STATUSES.find((x) => x.id === (c.status?.to as ProjectStatus));
        add(
          "status",
          icon(Box),
          <>
            changed status to <B>{s?.label ?? String(c.status.to)}</B>
          </>,
        );
      }
      if (c.priority) {
        const p = c.priority.to as Priority;
        add(
          "priority",
          icon(Box),
          p ? (
            <>
              set priority to <B>{PRIORITIES[p]?.label}</B>
            </>
          ) : (
            "removed the priority"
          ),
        );
      }
      if (c.leadId)
        add(
          "lead",
          icon(UserRound),
          c.leadId.to ? (
            <>
              made <B>{n.user(c.leadId.to)}</B> the lead
            </>
          ) : (
            "removed the lead"
          ),
        );
      for (const f of ["startDate", "targetDate"] as const) {
        if (!c[f]) continue;
        const what = f === "startDate" ? "start date" : "target date";
        const to = formatPlanned(c[f].to as Planned);
        add(
          f,
          icon(CalendarClock),
          to ? (
            <>
              set the {what} to <B>{to}</B>
            </>
          ) : (
            `removed the ${what}`
          ),
        );
      }
      const links = [
        { f: "teamIds", noun: "team", name: n.team, i: Users },
        { f: "memberIds", noun: "member", name: n.user, i: Users },
        { f: "labelIds", noun: "label", name: n.label, i: Tag },
      ] as const;
      for (const { f, noun, name, i } of links) {
        if (!c[f]) continue;
        const { added, removed } = diff(c[f].from, c[f].to);
        const many = (ids: string[]) => (ids.length > 1 ? `${noun}s` : noun);
        if (added.length)
          add(
            `${f}+`,
            icon(i),
            <>
              added {many(added)} <B>{list(added.map((id) => name(id)))}</B>
            </>,
          );
        if (removed.length)
          add(
            `${f}-`,
            icon(i),
            <>
              removed {many(removed)} <B>{list(removed.map((id) => name(id)))}</B>
            </>,
          );
      }
      break;
    }
  }
  return out;
}

/** Feed lines for a project, oldest first. Updates become a line, or a card via `renderUpdate`. */
function useActivityLines(project: SyncedProject) {
  const names = useNames(project.workspaceId);
  const milestones = useMilestones(project.id);
  const { blockedBy, blocking } = useProjectDependencies(project.id);
  const updates = useProjectUpdates(project.id);
  const version = `${milestones.map((m) => m.updatedAt).join()}|${blockedBy.length}|${blocking.length}`;
  const { data: history = [], isPending } = useProjectHistory(project, version);
  const lines = useMemo(() => {
    const rows: (
      | { type: "line"; line: Line }
      | { type: "update"; update: SyncedProjectUpdate; at: string }
    )[] = [];
    for (const e of history)
      for (const l of describe(e, names))
        rows.push({ type: "line", line: { ...l, at: e.createdAt, actorId: e.actorId } });
    for (const u of updates) rows.push({ type: "update", update: u, at: u.createdAt });
    const at = (r: (typeof rows)[number]) => (r.type === "line" ? r.line.at : r.at);
    return rows.sort((a, b) => at(a).localeCompare(at(b)));
  }, [history, updates, names]);
  return { lines, names, isPending };
}

export function ProjectActivity({
  project,
  limit,
  renderUpdate,
}: {
  project: SyncedProject;
  /** Show only the newest N entries (sidebar). */
  limit?: number;
  /** Full cards for updates (Activity tab); otherwise a one-line mention. */
  renderUpdate?: (update: SyncedProjectUpdate) => ReactNode;
}) {
  const { lines, names, isPending } = useActivityLines(project);
  const shown = limit ? lines.slice(-limit) : lines;
  if (isPending && shown.length === 0)
    return <p className="text-[12px] text-muted-foreground">Loading activity…</p>;
  if (shown.length === 0)
    return <p className="text-[12px] text-muted-foreground">No activity yet.</p>;
  return (
    <ol
      aria-label={limit ? "Recent project activity" : "Project activity"}
      className="flex flex-col gap-2.5"
    >
      {shown.map((r) => {
        if (r.type === "update" && renderUpdate)
          return (
            <li key={r.update.id} className="py-1">
              {renderUpdate(r.update)}
            </li>
          );
        const line: Line =
          r.type === "line"
            ? r.line
            : {
                key: r.update.id,
                at: r.update.createdAt,
                actorId: r.update.userId,
                icon: <HealthIcon health={r.update.health} />,
                text: (
                  <>
                    posted an update · <B>{healthLabel(r.update.health)}</B>
                  </>
                ),
              };
        return (
          <li key={line.key} className="flex items-start gap-2 text-[12px] text-muted-foreground">
            <span className="mt-px flex size-4 shrink-0 items-center justify-center">
              {line.icon}
            </span>
            <span className="min-w-0">
              <B>{line.actorId ? names.user(line.actorId) : "Clyra"}</B> {line.text}
              <span className="text-muted-foreground/70"> · </span>
              <time dateTime={line.at} title={new Date(line.at).toLocaleString()}>
                {relativeTime(line.at)}
              </time>
            </span>
          </li>
        );
      })}
    </ol>
  );
}
