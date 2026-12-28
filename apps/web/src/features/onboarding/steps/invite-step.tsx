import { type inviteRoleSchema, invitesSchema } from "@clyra/domain";
import { Button } from "@clyra/ui/components/button";
import { FieldError, FieldGroup, FieldLabel } from "@clyra/ui/components/field";
import { Input } from "@clyra/ui/components/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@clyra/ui/components/select";
import { toast } from "@clyra/ui/components/sonner";
import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { Plus, X } from "lucide-react";
import { useState } from "react";
import type { z } from "zod";
import { type InviteLink, InviteLinks } from "#/features/invitations/index.ts";
import { FormAlert, toErrors, useAppForm } from "#/shared/form/index.ts";
import { api } from "#/shared/lib/api.ts";
import { configQuery } from "#/shared/lib/queries.ts";
import { useMe } from "#/shared/lib/use-me.ts";
import { StepFrame } from "../components/step-frame.tsx";
import { setDraft } from "../store.ts";

type Role = z.infer<typeof inviteRoleSchema>;
const ROLES: { value: Role; label: string; hint: string }[] = [
  { value: "admin", label: "Admin", hint: "Manage workspace settings and members" },
  { value: "member", label: "Member", hint: "Create and edit issues in their teams" },
  { value: "guest", label: "Guest", hint: "Only sees teams they're invited to" },
];

const blank = () => ({ email: "", role: "member" as Role });

export function InviteStep() {
  const me = useMe();
  const navigate = useNavigate();
  const inviteEmails = useQuery(configQuery).data?.inviteEmails ?? true;
  const [links, setLinks] = useState<InviteLink[]>([]);
  const [formError, setFormError] = useState<string | null>(null);
  const workspace =
    me.workspaces.find((w) => w.id === me.onboarding.workspaceId) ?? me.workspaces[0];
  const done = () =>
    navigate({ to: "/$workspace", params: { workspace: workspace?.urlKey ?? "" } });

  const form = useAppForm({
    defaultValues: { invites: [blank(), blank(), blank()] },
    listeners: {
      onChange: ({ formApi }) =>
        setDraft({
          invites: formApi.state.values.invites
            .map((i) => i.email.trim())
            .filter((e) => e.includes("@")),
        }),
    },
    validators: {
      onSubmit: ({ value }) => {
        const filled = value.invites.filter((i) => i.email.trim());
        if (filled.length === 0) return "Add at least one email, or skip for now.";
        const parsed = invitesSchema.safeParse({ invites: filled });
        if (parsed.success) return undefined;
        // Map issues back to the visible row index.
        const fields: Record<string, string> = {};
        for (const issue of parsed.error.issues) {
          const row = filled[issue.path[1] as number];
          const index = row ? value.invites.indexOf(row) : -1;
          if (index >= 0) fields[`invites[${index}].email`] = issue.message;
        }
        return { fields };
      },
    },
    onSubmit: async ({ value }) => {
      setFormError(null);
      const invites = value.invites.filter((i) => i.email.trim());
      try {
        const res = await api<{ invited: string[]; skipped: string[]; links: InviteLink[] }>(
          `/api/v1/workspaces/${workspace?.id}/invitations`,
          { body: { invites } },
        );
        if (res.links.length) return setLinks(res.links);
        toast.success(
          res.invited.length === 1 ? "Invitation sent" : `${res.invited.length} invitations sent`,
          res.skipped.length
            ? { description: `${res.skipped.length} already in the workspace` }
            : undefined,
        );
        await done();
      } catch (e) {
        setFormError(e instanceof Error ? e.message : "Could not send invites.");
      }
    },
  });

  if (links.length)
    return (
      <StepFrame
        step="invite"
        title="Share the invitation links"
        description="This server doesn't email invitations, so pass the links on yourself."
      >
        <InviteLinks links={links} />
        <Button size="lg" className="mt-8 w-full" onClick={() => void done()}>
          Continue
        </Button>
      </StepFrame>
    );

  return (
    <StepFrame
      step="invite"
      title="Collaborate with your team"
      description="Clyra works best with your teammates. Invite them now or anytime from settings."
    >
      <form
        noValidate
        className="flex flex-1 flex-col"
        onSubmit={(e) => {
          e.preventDefault();
          void form.handleSubmit();
        }}
      >
        <form.AppForm>
          <FieldGroup className="gap-3">
            <div className="grid grid-cols-[1fr_120px_32px] gap-2">
              <FieldLabel>Email</FieldLabel>
              <FieldLabel>Role</FieldLabel>
            </div>
            <form.Field name="invites" mode="array">
              {(list) => (
                <>
                  {list.state.value.map((_, i) => (
                    // biome-ignore lint/suspicious/noArrayIndexKey: rows are positional form fields
                    <div key={i} className="grid grid-cols-[1fr_120px_32px] items-start gap-2">
                      <form.Field name={`invites[${i}].email`}>
                        {(field) => {
                          const invalid = !field.state.meta.isValid;
                          return (
                            <div className="flex flex-col gap-1.5">
                              <Input
                                type="email"
                                aria-label={`Email ${i + 1}`}
                                placeholder="teammate@company.com"
                                autoFocus={i === 0}
                                value={field.state.value}
                                onBlur={field.handleBlur}
                                onChange={(e) => field.handleChange(e.target.value)}
                                aria-invalid={invalid}
                              />
                              {invalid && <FieldError errors={toErrors(field.state.meta.errors)} />}
                            </div>
                          );
                        }}
                      </form.Field>
                      <form.Field name={`invites[${i}].role`}>
                        {(field) => (
                          <Select
                            value={field.state.value}
                            onValueChange={(v) => field.handleChange(v as Role)}
                          >
                            <SelectTrigger aria-label={`Role ${i + 1}`} className="w-full">
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              {ROLES.map((r) => (
                                <SelectItem key={r.value} value={r.value}>
                                  <div className="flex flex-col">
                                    <span>{r.label}</span>
                                  </div>
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        )}
                      </form.Field>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        aria-label={`Remove row ${i + 1}`}
                        disabled={list.state.value.length === 1}
                        onClick={() => list.removeValue(i)}
                      >
                        <X />
                      </Button>
                    </div>
                  ))}
                  {list.state.value.length < 20 && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="w-fit text-muted-foreground"
                      onClick={() => list.pushValue(blank())}
                    >
                      <Plus /> Add another
                    </Button>
                  )}
                </>
              )}
            </form.Field>
            <form.Subscribe selector={(s) => s.errorMap.onSubmit}>
              {(err) => <FormAlert message={typeof err === "string" ? err : formError} />}
            </form.Subscribe>
          </FieldGroup>
          <div className="mt-8 flex flex-col gap-2">
            <form.SubmitButton>
              {inviteEmails ? "Send invites" : "Create invitation links"}
            </form.SubmitButton>
            <Button type="button" variant="ghost" size="lg" onClick={() => void done()}>
              Skip for now
            </Button>
          </div>
          <p className="mt-6 text-xs text-muted-foreground">
            Invited people get admin, member or guest access. You can change roles anytime.
          </p>
        </form.AppForm>
      </form>
    </StepFrame>
  );
}
