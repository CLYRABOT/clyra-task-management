/**
 * Creates an initiative in place: the first row of the list, or of an initiative's
 * sub-initiatives. Enter creates, ⌘/Ctrl+Enter creates and starts the next one, Esc cancels.
 * The rich description is written on the initiative's page afterwards.
 */
import {
  type CreateInitiativeInput,
  createInitiativeSchema,
  type InitiativeStatus,
  newId,
  PRIORITIES,
  type Priority,
  type SyncedProjectLabel,
  type SyncedUser,
} from "@clyra/domain";
import { Button } from "@clyra/ui/components/button";
import { Kbd } from "@clyra/ui/components/kbd";
import { toast } from "@clyra/ui/components/sonner";
import { cn } from "@clyra/ui/lib/utils";
import { useStore } from "@tanstack/react-form";
import { CalendarClock, Tag, UserRound } from "lucide-react";
import { type KeyboardEvent, useEffect, useRef, useState } from "react";
import {
  createInitiative,
  createProjectLabel,
  Pill,
  PriorityPicker,
  useProjectLabels,
  useUsers,
} from "#/features/issues/index.ts";
import {
  formatPlanned,
  PersonPicker,
  PlannedDatePicker,
  ProjectIconPicker,
  ProjectLabelsPicker,
} from "#/features/projects/index.ts";
import { PriorityIcon } from "#/shared/components/status-icon.tsx";
import { UserAvatar } from "#/shared/components/user-avatar.tsx";
import { FormAlert, toErrors, useAppForm } from "#/shared/form/index.ts";
import type { ComposerDefaults } from "../../model/composer-defaults.ts";
import { closeInitiativeDraft, startInitiativeDraft } from "../../store/composer-store.ts";
import {
  InitiativeIcon,
  InitiativeStatusIcon,
  InitiativeStatusPicker,
  statusLabel,
} from "../initiative-bits.tsx";

const NO_DEFAULTS: ComposerDefaults = {
  status: "planned",
  priority: 0,
  ownerId: null,
  labelIds: [],
};

/** How long to wait for the server before treating the create as queued (offline). */
const SETTLE_MS = 4000;

type PlannedValue = Parameters<typeof PlannedDatePicker>[0]["value"];

export function InlineInitiativeComposer({
  workspaceId,
  parentIds = [],
  defaults = NO_DEFAULTS,
  className,
}: {
  workspaceId: string;
  parentIds?: string[];
  defaults?: ComposerDefaults;
  className?: string;
}) {
  const users = useUsers(workspaceId);
  const labels = useProjectLabels(workspaceId);
  const [formError, setFormError] = useState<string | null>(null);
  const sub = parentIds.length > 0;
  const root = useRef<HTMLFormElement>(null);
  // Opened from a button that may be far up the page (sub-initiatives sit at the bottom).
  useEffect(() => {
    root.current?.scrollIntoView({ block: "nearest" });
  }, []);

  // Computed once per mount: a new defaultValues object on every render would reset the form.
  const [initial] = useState<CreateInitiativeInput>(() => ({
    id: newId(),
    name: "",
    summary: "",
    icon: null,
    color: null,
    status: defaults.status,
    priority: defaults.priority,
    ownerId: defaults.ownerId,
    labelIds: defaults.labelIds,
    targetDate: null,
    description: null,
    parentIds,
    projectIds: [],
  }));
  // Set by ⌘/Ctrl+Enter just before submitting: create, then start the next one. A ref, as
  // the submit handler runs before React re-renders.
  const another = useRef(false);

  const form = useAppForm({
    defaultValues: initial,
    validators: { onSubmit: createInitiativeSchema },
    onSubmit: async ({ value, formApi }) => {
      setFormError(null);
      const saving = createInitiative(workspaceId, {
        ...value,
        summary: value.summary?.trim() || null,
      });
      // Wait briefly so a taken name shows on the field; offline the change is queued.
      const settled = await Promise.race([
        saving.then(
          () => "ok" as const,
          (e: unknown) => e,
        ),
        new Promise<"queued">((r) => setTimeout(() => r("queued"), SETTLE_MS)),
      ]);
      if (settled === "ok" || settled === "queued") {
        toast.success(`Created ${value.name.trim()}`);
        if (another.current) startInitiativeDraft(parentIds);
        else closeInitiativeDraft();
        return;
      }
      // Sync rejections carry the CommandError's field, like ApiError does for REST.
      const err = settled as { message?: string; field?: string };
      if (err.field === "name")
        formApi.setFieldMeta("name", (m) => ({
          ...m,
          isTouched: true,
          errorMap: { ...m.errorMap, onSubmit: err.message },
        }));
      else setFormError(err.message ?? "Couldn't create the initiative");
    },
  });

  const submit = (next: boolean) => {
    another.current = next;
    void form.handleSubmit();
  };

  const onKeyDown = (e: KeyboardEvent<HTMLFormElement>) => {
    // Pickers render in portals; their keys bubble here through React but aren't ours.
    if (!e.currentTarget.contains(e.target as Node)) return;
    if (e.key === "Escape") {
      e.preventDefault();
      closeInitiativeDraft();
    } else if (e.key === "Enter" && (e.target as HTMLElement).tagName === "INPUT") {
      e.preventDefault();
      submit(e.metaKey || e.ctrlKey);
    }
  };

  const values = useStore(form.store, (s) => s.values);
  const status = (values.status ?? "planned") as InitiativeStatus;
  const priority = (values.priority ?? 0) as Priority;

  return (
    <form
      ref={root}
      noValidate
      aria-label={sub ? "New sub-initiative" : "New initiative"}
      onKeyDown={onKeyDown}
      onSubmit={(e) => {
        e.preventDefault();
        submit(false);
      }}
      className={cn(
        "scroll-my-4 rounded-lg border bg-background shadow-xs transition-shadow focus-within:border-ring focus-within:ring-[3px] focus-within:ring-ring/20",
        className,
      )}
    >
      <div className="flex items-start gap-2.5 px-3 pt-2.5">
        <ProjectIconPicker
          icon={values.icon ?? null}
          color={values.color ?? null}
          onChange={(next) => {
            form.setFieldValue("icon", next.icon);
            form.setFieldValue("color", next.color);
          }}
        >
          <button
            type="button"
            aria-label="Initiative icon"
            className="mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-md border bg-subtle transition-colors outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring/50 data-[state=open]:bg-accent"
          >
            <InitiativeIcon
              initiative={{ icon: values.icon ?? null, color: values.color ?? null }}
              className="size-3.5"
            />
          </button>
        </ProjectIconPicker>
        <div className="min-w-0 flex-1">
          <form.Field name="name">
            {(f) => {
              const invalid = f.state.meta.isTouched && !f.state.meta.isValid;
              return (
                <>
                  <input
                    // biome-ignore lint/a11y/noAutofocus: the composer opens to name an initiative
                    autoFocus
                    aria-label="Initiative name"
                    aria-invalid={invalid}
                    aria-describedby={invalid ? "initiative-name-error" : undefined}
                    placeholder="Initiative name"
                    value={f.state.value}
                    onChange={(e) => f.handleChange(e.target.value)}
                    onBlur={f.handleBlur}
                    className="h-7 w-full bg-transparent text-[14px] font-medium outline-none placeholder:text-muted-foreground/60 aria-invalid:placeholder:text-destructive/60"
                  />
                  {invalid && (
                    <p
                      id="initiative-name-error"
                      role="alert"
                      className="pb-0.5 text-[12px] text-destructive"
                    >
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
                className="h-6 w-full bg-transparent text-[13px] text-muted-foreground outline-none placeholder:text-muted-foreground/50"
              />
            )}
          </form.Field>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-1.5 px-3 pt-2 pb-2.5 sm:pl-11.5">
        <InitiativeStatusPicker value={status} onChange={(s) => form.setFieldValue("status", s)}>
          <Pill aria-label={`Status: ${statusLabel(status)}`}>
            <InitiativeStatusIcon status={status} />
            {statusLabel(status)}
          </Pill>
        </InitiativeStatusPicker>
        <PriorityPicker value={priority} onChange={(p) => form.setFieldValue("priority", p)}>
          <Pill aria-label={`Priority: ${PRIORITIES[priority]?.label}`}>
            <PriorityIcon level={priority} className="text-muted-foreground" />
            {PRIORITIES[priority]?.label}
          </Pill>
        </PriorityPicker>
        <OwnerField
          users={users}
          value={values.ownerId ?? null}
          onChange={(id) => form.setFieldValue("ownerId", id)}
        />
        <TargetDateField
          value={values.targetDate ?? null}
          onChange={(d) => form.setFieldValue("targetDate", d)}
        />
        <LabelsField
          labels={labels}
          value={values.labelIds ?? []}
          onChange={(ids) => form.setFieldValue("labelIds", ids)}
          onCreate={(name, color) => createProjectLabel(workspaceId, { name, color })}
        />

        <div className="ml-auto flex items-center gap-1.5">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-7"
            onClick={closeInitiativeDraft}
          >
            Cancel
          </Button>
          <form.Subscribe selector={(s) => s.isSubmitting}>
            {(submitting) => (
              <Button
                type="submit"
                size="sm"
                className="h-7 gap-2"
                disabled={submitting}
                title="Enter to create · ⌘/Ctrl+Enter to create another"
              >
                {sub ? "Create sub-initiative" : "Create initiative"}
                <Kbd className="hidden h-4 min-w-4 bg-primary-foreground/20 px-1 text-[10px] text-primary-foreground sm:inline-flex">
                  ↵
                </Kbd>
              </Button>
            )}
          </form.Subscribe>
        </div>
      </div>

      {formError && (
        <div className="px-3 pb-2.5">
          <FormAlert message={formError} />
        </div>
      )}
    </form>
  );
}

function OwnerField({
  users,
  value,
  onChange,
}: {
  users: SyncedUser[];
  value: string | null;
  onChange: (id: string | null) => void;
}) {
  const owner = users.find((u) => u.id === value);
  return (
    <PersonPicker
      label="Set owner"
      noneLabel="No owner"
      users={users}
      value={value}
      onChange={onChange}
    >
      <Pill aria-label={`Owner: ${owner?.name ?? "None"}`}>
        {owner ? (
          <UserAvatar id={owner.id} name={owner.name} image={owner.image} className="size-4" />
        ) : (
          <UserRound className="size-3.5 text-muted-foreground" aria-hidden="true" />
        )}
        {owner?.name ?? "Owner"}
      </Pill>
    </PersonPicker>
  );
}

function TargetDateField({
  value,
  onChange,
}: {
  value: PlannedValue;
  onChange: (date: PlannedValue) => void;
}) {
  return (
    <PlannedDatePicker label="Target date" value={value} onChange={onChange}>
      <Pill aria-label={`Target date: ${formatPlanned(value) ?? "None"}`}>
        <CalendarClock className="size-3.5 text-muted-foreground" aria-hidden="true" />
        {formatPlanned(value) ?? "Target date"}
      </Pill>
    </PlannedDatePicker>
  );
}

function LabelsField({
  labels,
  value: labelIds,
  onChange,
  onCreate,
}: {
  labels: SyncedProjectLabel[];
  value: string[];
  onChange: (ids: string[]) => void;
  onCreate: (name: string, color: string) => SyncedProjectLabel;
}) {
  const firstLabel = labels.find((l) => l.id === labelIds[0]);
  return (
    <ProjectLabelsPicker labels={labels} value={labelIds} onChange={onChange} onCreate={onCreate}>
      <Pill
        aria-label={`Labels: ${labelIds.length === 0 ? "None" : labelIds.length === 1 ? firstLabel?.name : `${labelIds.length} labels`}`}
      >
        {firstLabel ? (
          <span
            aria-hidden="true"
            className="size-2 rounded-full"
            style={{ backgroundColor: firstLabel.color }}
          />
        ) : (
          <Tag className="size-3.5 text-muted-foreground" aria-hidden="true" />
        )}
        {labelIds.length === 0
          ? "Labels"
          : labelIds.length === 1
            ? firstLabel?.name
            : `${labelIds.length} labels`}
      </Pill>
    </ProjectLabelsPicker>
  );
}
