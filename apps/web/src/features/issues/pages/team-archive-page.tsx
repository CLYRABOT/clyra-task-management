/**
 * A team's archive (T16): archived issues, completed cycles, and issues and projects deleted in
 * the last 30 days. Archived work is read-only here until it's restored.
 */
import { issueIdentifier, type SyncedTeam } from "@clyra/domain";
import { Button } from "@clyra/ui/components/button";
import { toast } from "@clyra/ui/components/sonner";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Archive, ChevronRight, Layers } from "lucide-react";
import type { ReactNode } from "react";
import { PageHeader } from "#/shared/components/page-header.tsx";
import { useShortcut } from "#/shared/lib/shortcuts.ts";
import { useCurrentWorkspace } from "#/shared/lib/use-workspace.ts";
import { TeamIcon } from "../components/bits.tsx";
import { CycleIcon, cycleRange } from "../components/cycle-bits.tsx";
import { EmptyState } from "../components/empty-state.tsx";
import { ProjectIcon } from "../components/project-bits.tsx";
import { restoreIssue, restoreProject, teamArchiveQuery, unarchiveIssue } from "../data/archive.ts";
import { useTeamCycles } from "../data/cycles.ts";
import { useTeamByKey } from "../data/hooks.ts";

const TRASH_DAYS = 30;
const errorText = (e: unknown) => (e instanceof Error ? e.message : "Something went wrong");

export function TeamArchivePage({ teamKey }: { teamKey: string }) {
  const workspace = useCurrentWorkspace();
  const team = useTeamByKey(workspace.id, teamKey);
  if (!team)
    return (
      <EmptyState
        icon={Layers}
        title="Team not found"
        description={`There's no team with the key ${teamKey.toUpperCase()} in this workspace.`}
      />
    );
  return <ArchiveView team={team} />;
}

function ArchiveView({ team }: { team: SyncedTeam }) {
  const workspace = useCurrentWorkspace();
  const queryClient = useQueryClient();
  const query = teamArchiveQuery(workspace.id, team.id);
  const { data, isPending } = useQuery(query);
  const cycles = useTeamCycles(team);
  const completed = cycles.past;
  const refresh = () => queryClient.invalidateQueries({ queryKey: query.queryKey });
  const run = (p: Promise<unknown>, done: string) =>
    p
      .then(() => {
        toast.success(done);
        return refresh();
      })
      .catch((e) => toast.error(errorText(e)));
  const first = data?.archivedIssues[0] ?? data?.deletedIssues[0];
  // # restores the newest item, the way Linear's archive does for the focused one.
  useShortcut({ id: "archive-restore", keys: "#", label: "Restore", group: "Archive" }, () => {
    if (!first) return;
    if (data?.archivedIssues[0])
      void run(unarchiveIssue(workspace.id, first.id), "Restored to the team");
    else void run(restoreIssue(workspace.id, first.id), "Restored");
  });
  const id = (number: number) => issueIdentifier(team.key, number);

  return (
    <>
      <PageHeader>
        <TeamIcon team={team} />
        <Link
          to="/$workspace/team/$teamKey"
          params={{ workspace: workspace.urlKey, teamKey: team.key }}
          className="truncate font-medium hover:text-foreground/80"
        >
          {team.name}
        </Link>
        <ChevronRight className="size-3.5 shrink-0 text-muted-foreground/60" aria-hidden />
        <h1 className="truncate text-muted-foreground">Archive</h1>
      </PageHeader>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex w-full max-w-3xl flex-col gap-10 px-5 py-8 md:px-10">
          <Section title="Archived issues" empty="No archived issues." loading={isPending}>
            {data?.archivedIssues.map((i) => (
              <Row
                key={i.id}
                lead={
                  <span className="font-mono text-xs text-muted-foreground">{id(i.number)}</span>
                }
                title={i.title}
                meta="Archived · read-only"
                action={
                  <Button
                    size="sm"
                    variant="outline"
                    aria-label={`Restore ${id(i.number)}`}
                    onClick={() =>
                      void run(unarchiveIssue(workspace.id, i.id), `Restored ${id(i.number)}`)
                    }
                  >
                    Restore
                  </Button>
                }
              />
            ))}
          </Section>
          <Section title="Completed cycles" empty="No completed cycles yet." loading={false}>
            {completed.map((c) => (
              <li key={c.id}>
                <Link
                  to="/$workspace/team/$teamKey/cycle/$number"
                  params={{
                    workspace: workspace.urlKey,
                    teamKey: team.key,
                    number: String(c.number),
                  }}
                  className="flex items-center gap-3 px-4 py-2.5 text-[13px] hover:bg-subtle"
                >
                  <CycleIcon phase="past" progress={1} className="size-4 text-muted-foreground" />
                  <span className="flex-1 truncate font-medium">
                    {c.name ?? `Cycle ${c.number}`}
                  </span>
                  <span className="text-xs text-muted-foreground">{cycleRange(c)}</span>
                </Link>
              </li>
            ))}
          </Section>
          <Section
            title="Recently deleted"
            description={`Deleted issues and projects can be restored for ${TRASH_DAYS} days.`}
            empty="Nothing deleted recently."
            loading={isPending}
          >
            {data?.deletedIssues.map((i) => (
              <Row
                key={i.id}
                lead={
                  <span className="font-mono text-xs text-muted-foreground">{id(i.number)}</span>
                }
                title={i.title}
                meta="Deleted issue"
                action={
                  <Button
                    size="sm"
                    variant="outline"
                    aria-label={`Restore ${id(i.number)}`}
                    onClick={() =>
                      void run(restoreIssue(workspace.id, i.id), `Restored ${id(i.number)}`)
                    }
                  >
                    Restore
                  </Button>
                }
              />
            ))}
            {data?.deletedProjects.map((p) => (
              <Row
                key={p.id}
                lead={<ProjectIcon project={p} />}
                title={p.name}
                meta="Deleted project"
                action={
                  <Button
                    size="sm"
                    variant="outline"
                    aria-label={`Restore ${p.name}`}
                    onClick={() =>
                      void run(restoreProject(workspace.id, p.id), `Restored ${p.name}`)
                    }
                  >
                    Restore
                  </Button>
                }
              />
            ))}
          </Section>
        </div>
      </div>
    </>
  );
}

function Section({
  title,
  description,
  empty,
  loading,
  children,
}: {
  title: string;
  description?: string;
  empty: string;
  loading: boolean;
  children: ReactNode;
}) {
  const items = Array.isArray(children)
    ? children.flat().filter(Boolean)
    : children
      ? [children]
      : [];
  const id = `archive-${title.toLowerCase().replace(/\s+/g, "-")}`;
  return (
    <section aria-labelledby={id}>
      <h2 id={id} className="text-sm font-semibold">
        {title}
      </h2>
      {description && <p className="mt-1 text-[13px] text-muted-foreground">{description}</p>}
      {items.length === 0 ? (
        <p className="mt-3 flex items-center gap-2 rounded-lg border border-dashed px-4 py-5 text-[13px] text-muted-foreground">
          <Archive className="size-4" aria-hidden />
          {loading ? "Loading…" : empty}
        </p>
      ) : (
        <ul aria-label={title} className="mt-3 divide-y rounded-lg border">
          {children}
        </ul>
      )}
    </section>
  );
}

function Row({
  lead,
  title,
  meta,
  action,
}: {
  lead: ReactNode;
  title: string;
  meta: string;
  action: ReactNode;
}) {
  return (
    <li className="flex items-center gap-3 px-4 py-2.5 text-[13px]">
      {lead}
      <span className="min-w-0 flex-1">
        <span className="block truncate font-medium">{title}</span>
        <span className="block text-xs text-muted-foreground">{meta}</span>
      </span>
      {action}
    </li>
  );
}
