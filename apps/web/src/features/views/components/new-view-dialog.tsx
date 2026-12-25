/**
 * "New view": name, description and who it's for. The view starts with no filter; it opens
 * right away so its filters can be set there.
 */
import { EMPTY_VIEW_FILTER, type ViewKind, type ViewScope, viewDetailsSchema } from "@clyra/domain";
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
import { createView, useTeams } from "#/features/issues/index.ts";
import { applyServerError, FormAlert, useAppForm } from "#/shared/form/index.ts";
import { useCurrentWorkspace } from "#/shared/lib/use-workspace.ts";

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

export function NewViewDialog({
  open,
  onOpenChange,
  kind,
  teamId,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  kind: ViewKind;
  /** Opened from a team's Views page: the view is that team's by default. */
  teamId?: string | null;
}) {
  const workspace = useCurrentWorkspace();
  const teams = useTeams(workspace.id);
  const navigate = useNavigate();
  const guest = workspace.role === "guest";
  const [placement, setPlacement] = useState(teamId ? `team:${teamId}` : "personal");
  const [formError, setFormError] = useState<string | null>(null);

  const form = useAppForm({
    defaultValues: { name: "", description: "" },
    validators: { onSubmit: viewDetailsSchema },
    onSubmit: async ({ value, formApi }) => {
      setFormError(null);
      try {
        const view = await createView(workspace.id, {
          kind,
          name: value.name.trim(),
          description: value.description.trim() || null,
          filter: EMPTY_VIEW_FILTER,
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
          <DialogTitle>New view</DialogTitle>
          <DialogDescription>
            A saved list of {KIND_NOUN[kind]} with its own filters.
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
          <form.AppField name="name">
            {(f) => <f.TextField label="Name" placeholder="e.g. Open bugs" autoFocus />}
          </form.AppField>
          <form.AppField name="description">
            {(f) => <f.TextField label="Description" placeholder="Optional" />}
          </form.AppField>
          <Field>
            <FieldLabel htmlFor="view-scope">Who can see it</FieldLabel>
            <Select value={placement} onValueChange={setPlacement}>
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
          <FormAlert message={formError} />
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <form.AppForm>
              <form.SubmitButton size="default" className="w-auto">
                Create view
              </form.SubmitButton>
            </form.AppForm>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
