/**
 * Create or edit a view: icon and colour, name, description and, when creating, who can see it.
 * Creating saves what the list shows now (its filter and display options) and opens the view.
 */
import {
  EMPTY_VIEW_FILTER,
  type SyncedView,
  type ViewFilterGroup,
  type ViewKind,
  type ViewScope,
  viewDetailsSchema,
} from "@clyra/domain";
import { Button } from "@clyra/ui/components/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@clyra/ui/components/dialog";
import { Field, FieldLabel } from "@clyra/ui/components/field";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from "@clyra/ui/components/select";
import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { createView, updateView, useTeams } from "#/features/issues/index.ts";
import { ProjectIconPicker } from "#/features/projects/index.ts";
import { applyServerError, FormAlert, useAppForm } from "#/shared/form/index.ts";
import { useCurrentWorkspace } from "#/shared/lib/use-workspace.ts";
import { ViewIcon } from "./view-icon.tsx";

const KIND_NOUN: Record<ViewKind, string> = {
  issue: "issues",
  project: "projects",
  initiative: "initiatives",
};

/** Scope picker value: "personal", "workspace" or "team:<id>". */
const toPlacement = (v: string): { scope: ViewScope; teamId: string | null } =>
  v.startsWith("team:")
    ? { scope: "team", teamId: v.slice(5) }
    : { scope: v as ViewScope, teamId: null };

export type ViewEditorTarget =
  | {
      mode: "create";
      kind: ViewKind;
      filter?: ViewFilterGroup;
      display?: Record<string, unknown>;
      teamId?: string | null;
    }
  | { mode: "edit"; view: SyncedView };

/** Who can see a new view. Guests can only make personal views. */
function ScopeField({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const workspace = useCurrentWorkspace();
  const teams = useTeams(workspace.id);
  const guest = workspace.role === "guest";
  return (
    <Field>
      <FieldLabel htmlFor="view-scope">Who can see it</FieldLabel>
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger id="view-scope" className="w-full">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="personal">Only me</SelectItem>
          {!guest && <SelectItem value="workspace">Everyone in the workspace</SelectItem>}
          {!guest && teams.length > 0 && (
            <>
              <SelectSeparator />
              <SelectGroup>
                <SelectLabel>Team</SelectLabel>
                {teams.map((t) => (
                  <SelectItem key={t.id} value={`team:${t.id}`}>
                    {t.name}
                  </SelectItem>
                ))}
              </SelectGroup>
            </>
          )}
        </SelectContent>
      </Select>
    </Field>
  );
}

export function ViewEditorDialog({
  open,
  onOpenChange,
  target,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  target: ViewEditorTarget;
}) {
  const workspace = useCurrentWorkspace();
  const navigate = useNavigate();
  const editing = target.mode === "edit" ? target.view : null;
  const kind = editing?.kind ?? (target.mode === "create" ? target.kind : "issue");
  const [look, setLook] = useState({
    icon: editing?.icon ?? null,
    color: editing?.color ?? null,
  });
  const [placement, setPlacement] = useState(
    target.mode === "create" && target.teamId ? `team:${target.teamId}` : "personal",
  );
  const [formError, setFormError] = useState<string | null>(null);

  const form = useAppForm({
    defaultValues: { name: editing?.name ?? "", description: editing?.description ?? "" },
    validators: { onSubmit: viewDetailsSchema },
    onSubmit: async ({ value, formApi }) => {
      setFormError(null);
      const details = {
        name: value.name.trim(),
        description: value.description.trim() || null,
        icon: look.icon,
        color: look.color,
      };
      try {
        if (editing) {
          await updateView(workspace.id, editing.id, details);
          onOpenChange(false);
          return;
        }
        const view = await createView(workspace.id, {
          kind,
          ...details,
          filter: (target.mode === "create" && target.filter) || EMPTY_VIEW_FILTER,
          display: (target.mode === "create" && target.display) || {},
          ...toPlacement(placement),
        });
        onOpenChange(false);
        formApi.reset();
        await navigate({
          to: "/$workspace/view/$viewId",
          params: { workspace: workspace.urlKey, viewId: view.id },
        });
      } catch (e) {
        setFormError(
          applyServerError(formApi.setFieldMeta, ["name", "description"] as const, e) || null,
        );
      }
    },
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{editing ? "Edit view" : "New view"}</DialogTitle>
          <DialogDescription>
            {editing
              ? "Change how the view is named and shown."
              : `A saved list of ${KIND_NOUN[kind]} with its own filters.`}
          </DialogDescription>
        </DialogHeader>
        <form
          noValidate
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            void form.handleSubmit();
          }}
        >
          <div className="flex items-end gap-2">
            <ProjectIconPicker
              icon={look.icon}
              color={look.color}
              onChange={setLook}
              label="View icon"
            >
              <Button
                type="button"
                variant="outline"
                size="icon"
                aria-label="View icon"
                className="mb-px shrink-0"
              >
                <ViewIcon view={{ kind, ...look }} />
              </Button>
            </ProjectIconPicker>
            <div className="min-w-0 flex-1">
              <form.AppField name="name">
                {(f) => <f.TextField label="Name" placeholder="e.g. Open bugs" autoFocus />}
              </form.AppField>
            </div>
          </div>
          <form.AppField name="description">
            {(f) => <f.TextField label="Description" placeholder="Optional" />}
          </form.AppField>
          {!editing && <ScopeField value={placement} onChange={setPlacement} />}
          <FormAlert message={formError} />
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <form.AppForm>
              <form.SubmitButton size="default" className="w-auto">
                {editing ? "Save" : "Create view"}
              </form.SubmitButton>
            </form.AppForm>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
