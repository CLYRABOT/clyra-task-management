import {
  type CreateInitiativeInput,
  createInitiativeSchema,
  type InitiativeStatus,
  newId,
  PRIORITIES,
  type Priority,
} from "@clyra/domain";
import { Button } from "@clyra/ui/components/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@clyra/ui/components/dialog";
import { Kbd } from "@clyra/ui/components/kbd";
import { toast } from "@clyra/ui/components/sonner";
import { useStore } from "@tanstack/react-form";
import { CalendarClock, ChevronRight, UserRound, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import {
  createInitiative,
  LazyRichEditor,
  Pill,
  PriorityPicker,
  type RichEditorHandle,
  useInitiatives,
  useUsers,
} from "#/features/issues/index.ts";
import {
  formatPlanned,
  PersonPicker,
  PlannedDatePicker,
  ProjectIconPicker,
} from "#/features/projects/index.ts";
import { PriorityIcon } from "#/shared/components/status-icon.tsx";
import { UserAvatar } from "#/shared/components/user-avatar.tsx";
import { FormAlert, toErrors, useAppForm } from "#/shared/form/index.ts";
import { useCurrentWorkspace } from "#/shared/lib/use-workspace.ts";
import { closeCreateInitiative, useInitiativesUi } from "../ui-store.ts";
import {
  InitiativeIcon,
  InitiativeStatusIcon,
  InitiativeStatusPicker,
  statusLabel,
} from "./initiative-bits.tsx";

/** Mount once in the app shell; open it with `openCreateInitiative(parentIds)`. */
export function CreateInitiativeDialog() {
  const open = useInitiativesUi((s) => s.create.open);
  const session = useInitiativesUi((s) => s.create.session);
  const parentIds = useInitiativesUi((s) => s.create.parentIds);
  const workspace = useCurrentWorkspace();
  return (
    <Dialog open={open} onOpenChange={(o) => !o && closeCreateInitiative()}>
      <DialogContent
        showCloseButton={false}
        className="top-[8%] max-h-[84vh] translate-y-0 gap-0 overflow-hidden p-0 sm:max-w-[720px]"
      >
        <CreateInitiativeForm key={session} workspaceId={workspace.id} parentIds={parentIds} />
      </DialogContent>
    </Dialog>
  );
}

function CreateInitiativeForm({
  workspaceId,
  parentIds,
}: {
  workspaceId: string;
  parentIds: string[];
}) {
  const users = useUsers(workspaceId);
  const initiatives = useInitiatives(workspaceId);
  const editor = useRef<RichEditorHandle>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const parents = initiatives.filter((i) => parentIds.includes(i.id));

  // Computed once per mount: a new defaultValues object on every render would reset the form.
  const [initial] = useState<CreateInitiativeInput>(() => ({
    id: newId(),
    name: "",
    summary: "",
    icon: null,
    color: null,
    status: "planned",
    priority: 0,
    ownerId: null,
    targetDate: null,
    description: null,
    parentIds,
    projectIds: [],
  }));

  const form = useAppForm({
    defaultValues: initial,
    validators: { onSubmit: createInitiativeSchema },
    onSubmit: async ({ value, formApi }) => {
      setFormError(null);
      const description = editor.current?.isEmpty() ? null : (editor.current?.getJSON() ?? null);
      const saving = createInitiative(workspaceId, {
        ...value,
        summary: value.summary?.trim() || null,
        description: description as CreateInitiativeInput["description"],
      });
      // Wait briefly so a taken name shows on the field; offline the change is queued.
      const settled = await Promise.race([
        saving.then(
          () => "ok" as const,
          (e: unknown) => e,
        ),
        new Promise<"queued">((r) => setTimeout(() => r("queued"), 4000)),
      ]);
      if (settled === "ok" || settled === "queued") {
        toast.success(`Created ${value.name.trim()}`);
        closeCreateInitiative();
        return;
      }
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
  const status = (values.status ?? "planned") as InitiativeStatus;
  const priority = (values.priority ?? 0) as Priority;
  const owner = users.find((u) => u.id === values.ownerId);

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
        {parents.length > 0 && (
          <>
            <span className="flex max-w-60 items-center gap-1.5 truncate text-muted-foreground">
              <InitiativeIcon initiative={parents[0] ?? { icon: null, color: null }} />
              {parents.length === 1 ? parents[0]?.name : `${parents.length} initiatives`}
            </span>
            <ChevronRight className="size-3.5 text-muted-foreground" aria-hidden="true" />
          </>
        )}
        <DialogTitle className="text-[13px] font-medium">
          {parents.length ? "New sub-initiative" : "New initiative"}
        </DialogTitle>
        <DialogDescription className="sr-only">
          Name the initiative, then set its owner, target date and description.
        </DialogDescription>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          className="ml-auto size-7 text-muted-foreground"
          aria-label="Close"
          onClick={closeCreateInitiative}
        >
          <X className="size-4" aria-hidden="true" />
        </Button>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="px-6 pt-5">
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
              className="flex size-10 items-center justify-center rounded-lg border bg-subtle shadow-xs transition-colors outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring/50"
            >
              <InitiativeIcon
                initiative={{ icon: values.icon ?? null, color: values.color ?? null }}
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
                    // biome-ignore lint/a11y/noAutofocus: the dialog exists to name an initiative
                    autoFocus
                    aria-label="Initiative name"
                    aria-invalid={invalid}
                    placeholder="Initiative name"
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
          <PersonPicker
            label="Set owner"
            noneLabel="No owner"
            users={users}
            value={values.ownerId ?? null}
            onChange={(id) => form.setFieldValue("ownerId", id)}
          >
            <Pill aria-label={`Owner: ${owner?.name ?? "None"}`}>
              {owner ? (
                <UserAvatar name={owner.name} image={owner.image} className="size-4" />
              ) : (
                <UserRound className="size-3.5 text-muted-foreground" aria-hidden="true" />
              )}
              {owner?.name ?? "Owner"}
            </Pill>
          </PersonPicker>
          <PlannedDatePicker
            label="Target date"
            value={values.targetDate ?? null}
            onChange={(d) => form.setFieldValue("targetDate", d)}
          >
            <Pill aria-label={`Target date: ${formatPlanned(values.targetDate) ?? "None"}`}>
              <CalendarClock className="size-3.5 text-muted-foreground" aria-hidden="true" />
              {formatPlanned(values.targetDate) ?? "Target date"}
            </Pill>
          </PlannedDatePicker>
        </div>

        <div className="mx-6 mt-4 mb-5 border-t pt-4">
          <LazyRichEditor
            ref={editor}
            canEdit
            workspaceId={workspaceId}
            label="Initiative description"
            placeholder="Describe the goal, why it matters and how you'll know it's done…"
            className="min-h-28 text-[14px]"
          />
        </div>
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
          onClick={closeCreateInitiative}
        >
          Cancel
        </Button>
        <form.Subscribe selector={(s) => s.isSubmitting}>
          {(submitting) => (
            <Button type="submit" size="sm" className="h-8 gap-2" disabled={submitting}>
              Create initiative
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
