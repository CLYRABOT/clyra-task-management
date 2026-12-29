/** One initiative: identity, properties, description, its projects and sub-initiatives. */
import {
  initiativeIdentifier,
  initiativeNameSchema,
  initiativeProjectIds,
  nestingProblem,
  PRIORITIES,
  PROJECT_STATUSES,
  type Priority,
  projectSummarySchema,
  type SyncedInitiative,
  type SyncedProject,
} from "@clyra/domain";
import { Button } from "@clyra/ui/components/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
} from "@clyra/ui/components/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@clyra/ui/components/dropdown-menu";
import { toast } from "@clyra/ui/components/sonner";
import { cn } from "@clyra/ui/lib/utils";
import { Link, useNavigate } from "@tanstack/react-router";
import {
  CalendarClock,
  ChevronRight,
  Ellipsis,
  Link2,
  Network,
  Plus,
  Target,
  Trash2,
  UserRound,
  X,
} from "lucide-react";
import { type ReactNode, useMemo, useState } from "react";
import {
  addInitiativeParent,
  addInitiativeProject,
  ContainerDocuments,
  deleteInitiative,
  type InitiativeLinks,
  LazyInitiativeDescription,
  OptionPicker,
  Pill,
  PriorityPicker,
  ProjectIcon,
  ProjectPreview,
  ProjectStatusIcon,
  removeInitiativeParent,
  removeInitiativeProject,
  SubscribeButton,
  updateInitiative,
  useInitiative,
  useInitiativeLinks,
  useInitiatives,
  useInitiativeUpdates,
  useLatestProjectUpdates,
  useProjectProgress,
  useProjects,
  useUsers,
} from "#/features/issues/index.ts";
import {
  formatPlanned,
  HealthBadge,
  InlineText,
  PersonPicker,
  PlannedDatePicker,
  ProjectIconPicker,
} from "#/features/projects/index.ts";
import { PageHeader } from "#/shared/components/page-header.tsx";
import { PriorityIcon } from "#/shared/components/status-icon.tsx";
import { UserAvatar } from "#/shared/components/user-avatar.tsx";
import { copyText } from "#/shared/lib/clipboard.ts";
import { FavoriteButton } from "#/shared/lib/favorite-slot.tsx";
import { useCurrentWorkspace } from "#/shared/lib/use-workspace.ts";
import { InlineInitiativeComposer } from "../components/create/inline-initiative-composer.tsx";
import {
  InitiativeIcon,
  InitiativePreview,
  InitiativeStatusIcon,
  InitiativeStatusPicker,
  statusLabel,
  sumProgress,
} from "../components/initiative-bits.tsx";
import { InitiativeUpdates } from "../components/updates/initiative-updates.tsx";
import { draftIsFor, startInitiativeDraft, useInitiativeDraft } from "../store/composer-store.ts";

const ignore = () => {};

export function InitiativePage({ initiativeId }: { initiativeId: string }) {
  const workspace = useCurrentWorkspace();
  const initiative = useInitiative(initiativeId);
  if (!initiative) {
    return (
      <div className="flex min-h-0 flex-1 flex-col">
        <PageHeader>
          <Link
            to="/$workspace/initiatives"
            params={{ workspace: workspace.urlKey }}
            className="font-medium"
          >
            Initiatives
          </Link>
        </PageHeader>
        <div className="flex flex-1 flex-col items-center justify-center gap-2 p-8 text-center">
          <Target className="size-6 text-muted-foreground" aria-hidden="true" />
          <h1 className="text-sm font-semibold">Initiative not found</h1>
          <p className="text-[13px] text-muted-foreground">It may have been deleted.</p>
        </div>
      </div>
    );
  }
  return <InitiativeDetail key={initiative.id} initiative={initiative} />;
}

function InitiativeDetail({ initiative }: { initiative: SyncedInitiative }) {
  const workspace = useCurrentWorkspace();
  const ws = workspace.id;
  const navigate = useNavigate();
  const users = useUsers(ws);
  const initiatives = useInitiatives(ws);
  const links = useInitiativeLinks(ws);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const health = useInitiativeUpdates(initiative.id)[0]?.health;
  const canEdit = workspace.role !== "guest";
  const update = (patch: Parameters<typeof updateInitiative>[2]) =>
    void updateInitiative(ws, initiative.id, patch).catch(ignore);

  const owner = users.find((u) => u.id === initiative.ownerId);
  const target =
    initiative.targetDate && initiative.targetDateResolution
      ? { date: initiative.targetDate, resolution: initiative.targetDateResolution }
      : null;
  const priority = initiative.priority as Priority;
  const parentLinks = links.parents.filter((l) => l.initiativeId === initiative.id);
  const byId = useMemo(() => new Map(initiatives.map((i) => [i.id, i])), [initiatives]);

  const copyLink = () =>
    void copyText(
      `${window.location.origin}/${workspace.urlKey}/initiative/${initiative.id}`,
      "Link copied",
    );

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PageHeader
        actions={
          <>
            <SubscribeButton target={{ kind: "initiative", initiativeId: initiative.id }} />
            <Button
              variant="ghost"
              size="icon-sm"
              className="size-7 text-muted-foreground"
              aria-label="Copy initiative link"
              title="Copy link"
              onClick={copyLink}
            >
              <Link2 className="size-4" aria-hidden="true" />
            </Button>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  className="size-7 text-muted-foreground"
                  aria-label="Initiative actions"
                >
                  <Ellipsis className="size-4" aria-hidden="true" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-48">
                <DropdownMenuItem className="text-[13px]" onSelect={copyLink}>
                  <Link2 aria-hidden="true" /> Copy link
                </DropdownMenuItem>
                {canEdit && (
                  <>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem
                      variant="destructive"
                      className="text-[13px]"
                      onSelect={() => setConfirmDelete(true)}
                    >
                      <Trash2 aria-hidden="true" /> Delete initiative
                    </DropdownMenuItem>
                  </>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          </>
        }
      >
        <Link
          to="/$workspace/initiatives"
          params={{ workspace: workspace.urlKey }}
          className="rounded px-1 py-0.5 font-medium hover:bg-accent"
        >
          Initiatives
        </Link>
        <ChevronRight className="size-3.5 shrink-0 text-muted-foreground/60" aria-hidden="true" />
        <InitiativeIcon initiative={initiative} className="size-3.5" />
        <h1 className="truncate font-medium">{initiative.name}</h1>
        <span className="shrink-0 text-[12px] text-muted-foreground">
          {initiativeIdentifier(initiative.number)}
        </span>
        <FavoriteButton target={{ kind: "initiative", initiativeId: initiative.id }} />
      </PageHeader>

      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto max-w-3xl px-5 py-8 md:px-10">
          <ProjectIconPicker
            icon={initiative.icon}
            color={initiative.color}
            onChange={(next) => update(next)}
          >
            <button
              type="button"
              aria-label="Change initiative icon"
              disabled={!canEdit}
              className="flex size-10 items-center justify-center rounded-lg border bg-subtle transition-colors hover:bg-accent disabled:pointer-events-none data-[state=open]:bg-accent"
            >
              <InitiativeIcon initiative={initiative} className="size-5" />
            </button>
          </ProjectIconPicker>

          <InlineText
            label="Initiative name"
            value={initiative.name}
            readOnly={!canEdit}
            placeholder="Initiative name"
            className="mt-4 text-2xl font-semibold tracking-tight"
            validate={(v) => initiativeNameSchema.safeParse(v)}
            onSave={(name) => update({ name })}
          />
          <InlineText
            label="Summary"
            value={initiative.summary ?? ""}
            readOnly={!canEdit}
            placeholder="Add a short summary…"
            className="mt-1 text-[15px] text-muted-foreground"
            allowEmpty
            validate={(v) => projectSummarySchema.safeParse(v)}
            onSave={(summary) => update({ summary: summary || null })}
          />

          <section
            aria-label="Initiative properties"
            className="mt-4 flex flex-wrap items-center gap-1.5"
          >
            <InitiativeStatusPicker
              value={initiative.status}
              onChange={(status) => update({ status })}
            >
              <Pill disabled={!canEdit} aria-label={`Status: ${statusLabel(initiative.status)}`}>
                <InitiativeStatusIcon status={initiative.status} />
                {statusLabel(initiative.status)}
              </Pill>
            </InitiativeStatusPicker>
            <PriorityPicker value={priority} onChange={(p) => update({ priority: p })}>
              <Pill disabled={!canEdit} aria-label={`Priority: ${PRIORITIES[priority]?.label}`}>
                <PriorityIcon level={priority} className="text-muted-foreground" />
                {PRIORITIES[priority]?.label}
              </Pill>
            </PriorityPicker>
            <PersonPicker
              label="Set owner"
              noneLabel="No owner"
              users={users}
              value={initiative.ownerId}
              onChange={(ownerId) => update({ ownerId })}
            >
              <Pill disabled={!canEdit} aria-label={`Owner: ${owner?.name ?? "None"}`}>
                {owner ? (
                  <UserAvatar
                    id={owner.id}
                    name={owner.name}
                    image={owner.image}
                    className="size-4"
                  />
                ) : (
                  <UserRound className="size-3.5 text-muted-foreground" aria-hidden="true" />
                )}
                {owner?.name ?? "Owner"}
              </Pill>
            </PersonPicker>
            <PlannedDatePicker
              label="Target date"
              value={target}
              onChange={(targetDate) => update({ targetDate })}
            >
              <Pill
                disabled={!canEdit}
                aria-label={`Target date: ${formatPlanned(target) ?? "None"}`}
              >
                <CalendarClock className="size-3.5 text-muted-foreground" aria-hidden="true" />
                {formatPlanned(target) ?? "Target date"}
              </Pill>
            </PlannedDatePicker>
            <ParentsPicker
              initiative={initiative}
              initiatives={initiatives}
              links={links}
              canEdit={canEdit}
            />
            {health && <HealthBadge health={health} className="px-1.5" />}
          </section>

          {parentLinks.length > 0 && (
            <p className="mt-3 flex flex-wrap items-center gap-1.5 text-[12px] text-muted-foreground">
              Part of
              {parentLinks.map((l) => {
                const parent = byId.get(l.parentId);
                if (!parent) return null;
                return (
                  <Link
                    key={l.id}
                    to="/$workspace/initiative/$initiativeId"
                    params={{ workspace: workspace.urlKey, initiativeId: parent.id }}
                    className="inline-flex items-center gap-1 rounded px-1 py-0.5 font-medium text-foreground/80 hover:bg-accent"
                  >
                    <InitiativeIcon initiative={parent} className="size-3.5" />
                    {parent.name}
                  </Link>
                );
              })}
            </p>
          )}

          <InitiativeUpdates initiative={initiative} canEdit={canEdit} />

          <section aria-labelledby="description-heading" className="mt-10">
            <h2 id="description-heading" className="mb-3 text-[13px] font-semibold">
              Description
            </h2>
            <LazyInitiativeDescription
              key={initiative.id}
              workspaceId={ws}
              initiativeId={initiative.id}
              fallback={initiative.description}
            />
          </section>

          <InitiativeProjects initiative={initiative} links={links} canEdit={canEdit} />
          <SubInitiatives
            initiative={initiative}
            initiatives={initiatives}
            links={links}
            canEdit={canEdit}
          />
          <ContainerDocuments
            workspaceId={ws}
            workspaceKey={workspace.urlKey}
            place={{ container: "initiative", initiativeId: initiative.id }}
            canCreate={canEdit}
            className="mt-10"
          />
        </div>
      </div>

      <Dialog open={confirmDelete} onOpenChange={setConfirmDelete}>
        <DialogContent className="sm:max-w-md">
          <DialogTitle>Delete initiative “{initiative.name}”?</DialogTitle>
          <DialogDescription>
            The initiative is removed for everyone. Its projects and sub-initiatives stay; they're
            only unlinked from it.
          </DialogDescription>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setConfirmDelete(false)}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              onClick={async () => {
                setConfirmDelete(false);
                // Leave first: the initiative disappears from the local store once it's deleted.
                await navigate({
                  to: "/$workspace/initiatives",
                  params: { workspace: workspace.urlKey },
                });
                deleteInitiative(ws, initiative.id).then(
                  () => toast(`Deleted ${initiative.name}`),
                  () => {},
                );
              }}
            >
              Delete initiative
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

/** Parent initiatives: toggled in a multi-select that only offers valid nestings. */
function ParentsPicker({
  initiative,
  initiatives,
  links,
  canEdit,
}: {
  initiative: SyncedInitiative;
  initiatives: SyncedInitiative[];
  links: InitiativeLinks;
  canEdit: boolean;
}) {
  const ws = initiative.workspaceId;
  const mine = links.parents.filter((l) => l.initiativeId === initiative.id);
  const parentIds = mine.map((l) => l.parentId);
  const options = initiatives
    .filter(
      (i) => parentIds.includes(i.id) || nestingProblem(links.graph, initiative.id, i.id) === null,
    )
    .map((i) => ({
      value: i.id,
      label: i.name,
      icon: <InitiativeIcon initiative={i} />,
      preview: <InitiativePreview initiative={i} />,
    }));
  const toggle = (parentId: string) => {
    const link = mine.find((l) => l.parentId === parentId);
    const done = link
      ? removeInitiativeParent(ws, link.id)
      : addInitiativeParent(ws, initiative.id, parentId);
    done.catch((e: { message?: string }) =>
      toast.error(e.message ?? "Couldn't change the parent initiative"),
    );
  };
  return (
    <OptionPicker
      label="Set parent initiatives"
      multiple
      selected={parentIds}
      onSelect={toggle}
      options={options}
    >
      <Pill disabled={!canEdit} aria-label="Parent initiatives">
        <Network className="size-3.5 text-muted-foreground" aria-hidden="true" />
        {parentIds.length === 0
          ? "Parent"
          : parentIds.length === 1
            ? initiatives.find((i) => i.id === parentIds[0])?.name
            : `${parentIds.length} parents`}
      </Pill>
    </OptionPicker>
  );
}

function Section({
  title,
  count,
  actions,
  children,
}: {
  title: string;
  count: number;
  actions?: ReactNode;
  children: ReactNode;
}) {
  const id = `${title.toLowerCase().replace(/\W+/g, "-")}-heading`;
  return (
    <section aria-labelledby={id} className="mt-10">
      <div className="mb-2 flex items-center gap-2">
        <h2 id={id} className="text-[13px] font-semibold">
          {title}
        </h2>
        {count > 0 && (
          <span className="text-[12px] text-muted-foreground tabular-nums">{count}</span>
        )}
        <div className="ml-auto flex items-center gap-1">{actions}</div>
      </div>
      {children}
    </section>
  );
}

function InitiativeProjects({
  initiative,
  links,
  canEdit,
}: {
  initiative: SyncedInitiative;
  links: InitiativeLinks;
  canEdit: boolean;
}) {
  const ws = initiative.workspaceId;
  const workspace = useCurrentWorkspace();
  const projects = useProjects(ws);
  const progress = useProjectProgress(ws);
  const latest = useLatestProjectUpdates(ws);
  const users = useUsers(ws);
  const [includeSubs, setIncludeSubs] = useState(true);
  const direct = links.projects.filter((l) => l.initiativeId === initiative.id);
  const directIds = new Set(direct.map((l) => l.projectId));
  const shownIds = initiativeProjectIds(links.graph, links.projects, initiative.id, !includeSubs);
  const shown = projects.filter((p) => shownIds.has(p.id));
  const total = sumProgress(shownIds, progress);
  const hasSubs = (links.graph.children.get(initiative.id) ?? []).length > 0;

  const toggle = (projectId: string) => {
    const link = direct.find((l) => l.projectId === projectId);
    const done = link
      ? removeInitiativeProject(ws, link.id)
      : addInitiativeProject(ws, initiative.id, projectId);
    done.catch((e: { message?: string }) =>
      toast.error(e.message ?? "Couldn't change the initiative's projects"),
    );
  };

  return (
    <Section
      title="Projects"
      count={shown.length}
      actions={
        <>
          {hasSubs && (
            <Button
              variant="ghost"
              size="xs"
              className={cn("h-7 text-[12px] text-muted-foreground", includeSubs && "bg-accent")}
              aria-pressed={includeSubs}
              onClick={() => setIncludeSubs((v) => !v)}
            >
              Include sub-initiatives
            </Button>
          )}
          {canEdit && (
            <OptionPicker
              label="Add projects"
              align="end"
              multiple
              selected={[...directIds]}
              onSelect={toggle}
              options={projects.map((p) => ({
                value: p.id,
                label: p.name,
                icon: <ProjectIcon project={p} />,
                preview: <ProjectPreview project={p} />,
              }))}
            >
              <Button
                variant="ghost"
                size="icon-sm"
                className="size-7 text-muted-foreground"
                aria-label="Add projects"
              >
                <Plus className="size-4" aria-hidden="true" />
              </Button>
            </OptionPicker>
          )}
        </>
      }
    >
      {total.total > 0 && (
        <p className="mb-2 text-[12px] text-muted-foreground">
          {total.done} of {total.total} issues done · {Math.round(total.ratio * 100)}%
        </p>
      )}
      {shown.length === 0 ? (
        <p className="rounded-lg border border-dashed px-4 py-6 text-center text-[13px] text-muted-foreground">
          No projects yet. Add the projects that move this initiative forward.
        </p>
      ) : (
        <ul aria-label="Initiative projects" className="rounded-lg border">
          {shown.map((p) => (
            <ProjectRow
              key={p.id}
              project={p}
              workspaceKey={workspace.urlKey}
              progress={progress.get(p.id)}
              health={latest.get(p.id)?.health}
              lead={users.find((u) => u.id === p.leadId)}
              onRemove={canEdit && directIds.has(p.id) ? () => toggle(p.id) : undefined}
            />
          ))}
        </ul>
      )}
    </Section>
  );
}

function ProjectRow({
  project,
  workspaceKey,
  progress,
  health,
  lead,
  onRemove,
}: {
  project: SyncedProject;
  workspaceKey: string;
  progress: { total: number; done: number } | undefined;
  health: Parameters<typeof HealthBadge>[0]["health"] | undefined;
  lead: { name: string; image: string | null } | undefined;
  /** Only for projects linked to this initiative itself (not via a sub-initiative). */
  onRemove?: () => void;
}) {
  const ratio = progress?.total ? progress.done / progress.total : 0;
  const status = PROJECT_STATUSES.find((s) => s.id === project.status);
  return (
    <li className="group flex h-10 items-center gap-3 border-b px-3 text-[13px] last:border-b-0">
      <Link
        to="/$workspace/project/$projectId"
        params={{ workspace: workspaceKey, projectId: project.id }}
        className="flex min-w-0 flex-1 items-center gap-2.5 outline-none hover:underline focus-visible:underline"
      >
        <ProjectIcon project={project} />
        <span className="truncate font-medium">{project.name}</span>
      </Link>
      <span className="hidden w-24 sm:block">
        {health ? (
          <HealthBadge health={health} />
        ) : (
          <span className="text-muted-foreground">—</span>
        )}
      </span>
      <span className="hidden w-6 sm:block">
        {lead && (
          <UserAvatar id={project.leadId} name={lead.name} image={lead.image} className="size-5" />
        )}
      </span>
      <span className="hidden w-20 truncate text-muted-foreground md:block">
        {project.targetDate && project.targetDateResolution
          ? formatPlanned({ date: project.targetDate, resolution: project.targetDateResolution })
          : "—"}
      </span>
      <span className="flex w-24 items-center gap-2">
        <ProjectStatusIcon status={project.status} progress={ratio} />
        <span className="truncate text-muted-foreground">
          {project.status === "started" ? `${Math.round(ratio * 100)}%` : status?.label}
        </span>
      </span>
      <span className="w-6">
        {onRemove && (
          <Button
            variant="ghost"
            size="icon-sm"
            className="size-6 text-muted-foreground opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
            aria-label={`Remove ${project.name} from the initiative`}
            onClick={onRemove}
          >
            <X className="size-3.5" aria-hidden="true" />
          </Button>
        )}
      </span>
    </li>
  );
}

function SubInitiatives({
  initiative,
  initiatives,
  links,
  canEdit,
}: {
  initiative: SyncedInitiative;
  initiatives: SyncedInitiative[];
  links: InitiativeLinks;
  canEdit: boolean;
}) {
  const ws = initiative.workspaceId;
  const workspace = useCurrentWorkspace();
  const progress = useProjectProgress(ws);
  const childLinks = links.parents.filter((l) => l.parentId === initiative.id);
  const byId = new Map(initiatives.map((i) => [i.id, i]));
  const candidates = initiatives.filter(
    (i) => nestingProblem(links.graph, i.id, initiative.id) === null,
  );
  const fail = (e: { message?: string }) =>
    toast.error(e.message ?? "Couldn't change the sub-initiatives");
  const drafting = useInitiativeDraft((s) => draftIsFor(s, initiative.id));
  const session = useInitiativeDraft((s) => s.session);

  return (
    <Section
      title="Sub-initiatives"
      count={childLinks.length}
      actions={
        canEdit && (
          <>
            {candidates.length > 0 && (
              <OptionPicker
                label="Add existing initiative"
                align="end"
                selected={[]}
                onSelect={(id) => addInitiativeParent(ws, id, initiative.id).catch(fail)}
                options={candidates.map((i) => ({
                  value: i.id,
                  label: i.name,
                  icon: <InitiativeIcon initiative={i} />,
                  preview: <InitiativePreview initiative={i} />,
                }))}
              >
                <Button variant="ghost" size="xs" className="h-7 text-[12px] text-muted-foreground">
                  Add existing
                </Button>
              </OptionPicker>
            )}
            <Button
              variant="ghost"
              size="icon-sm"
              className="size-7 text-muted-foreground"
              aria-label="New sub-initiative"
              onClick={() => startInitiativeDraft([initiative.id])}
            >
              <Plus className="size-4" aria-hidden="true" />
            </Button>
          </>
        )
      }
    >
      {drafting && (
        <InlineInitiativeComposer
          key={session}
          workspaceId={ws}
          parentIds={[initiative.id]}
          className="mb-2"
        />
      )}
      {childLinks.length === 0 ? (
        !drafting && (
          <p className="rounded-lg border border-dashed px-4 py-6 text-center text-[13px] text-muted-foreground">
            No sub-initiatives. Break a large goal into smaller initiatives.
          </p>
        )
      ) : (
        <ul aria-label="Sub-initiatives" className="rounded-lg border">
          {childLinks.map((l) => {
            const child = byId.get(l.initiativeId);
            if (!child) return null;
            const ids = initiativeProjectIds(links.graph, links.projects, child.id);
            const ratio = sumProgress(ids, progress).ratio;
            return (
              <li
                key={l.id}
                className="group flex h-10 items-center gap-3 border-b px-3 text-[13px] last:border-b-0"
              >
                <Link
                  to="/$workspace/initiative/$initiativeId"
                  params={{ workspace: workspace.urlKey, initiativeId: child.id }}
                  className="flex min-w-0 flex-1 items-center gap-2.5 outline-none hover:underline focus-visible:underline"
                >
                  <InitiativeIcon initiative={child} />
                  <span className="truncate font-medium">{child.name}</span>
                </Link>
                <span className="hidden w-20 text-muted-foreground sm:block">
                  {ids.size} {ids.size === 1 ? "project" : "projects"}
                </span>
                <span className="flex w-28 items-center gap-2">
                  <InitiativeStatusIcon status={child.status} progress={ratio} />
                  <span className="truncate text-muted-foreground">
                    {statusLabel(child.status)}
                  </span>
                </span>
                <span className="w-6">
                  {canEdit && (
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      className="size-6 text-muted-foreground opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
                      aria-label={`Remove ${child.name} from sub-initiatives`}
                      onClick={() => removeInitiativeParent(ws, l.id).catch(fail)}
                    >
                      <X className="size-3.5" aria-hidden="true" />
                    </Button>
                  )}
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </Section>
  );
}
