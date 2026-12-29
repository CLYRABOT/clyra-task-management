import { type CreateProjectInput, createProjectSchema, newId } from "@clyra/domain";
import { toast } from "@clyra/ui/components/sonner";
import { useEffect, useRef, useState } from "react";
import { createProject, type RichEditorHandle } from "#/features/issues/index.ts";
import { useAppForm } from "#/shared/form/index.ts";
import { closeCreateProject } from "../ui-store.ts";

/** The create-project form: defaults, submit (with a short wait for the server) and ⌘/Ctrl+Enter. */
export function useCreateProjectForm(workspaceId: string, teamId: string) {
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

  return { form, editor, formError };
}

export type CreateProjectFormApi = ReturnType<typeof useCreateProjectForm>["form"];

/** Defaults are set at mount; these only satisfy the schema's optional input type. */
export function withDefaults(values: CreateProjectInput) {
  return {
    ...values,
    icon: values.icon ?? null,
    color: values.color ?? null,
    status: values.status ?? "backlog",
    priority: values.priority ?? 0,
    leadId: values.leadId ?? null,
    teamIds: values.teamIds ?? [],
    memberIds: values.memberIds ?? [],
    labelIds: values.labelIds ?? [],
    startDate: values.startDate ?? null,
    targetDate: values.targetDate ?? null,
    milestones: values.milestones ?? [],
    blockedByIds: values.blockedByIds ?? [],
  };
}

export type CreateProjectValues = ReturnType<typeof withDefaults>;
