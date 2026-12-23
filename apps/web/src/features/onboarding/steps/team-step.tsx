import { suggestTeamKey, teamSchema } from "@clyra/domain";
import { FieldGroup } from "@clyra/ui/components/field";
import { useStore } from "@tanstack/react-form";
import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { applyServerError, FormAlert, useAppForm } from "#/shared/form/index.ts";
import { api } from "#/shared/lib/api.ts";
import { meQuery } from "#/shared/lib/queries.ts";
import { useMe } from "#/shared/lib/use-me.ts";
import { StepFrame } from "../components/step-frame.tsx";
import { setDraft } from "../store.ts";

export function TeamStep() {
  const me = useMe();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [formError, setFormError] = useState<string | null>(null);
  const keyTouched = useRef(false);

  const form = useAppForm({
    defaultValues: { name: "Engineering", key: "ENG" },
    validators: { onSubmit: teamSchema },
    listeners: {
      onChange: ({ formApi }) =>
        setDraft({ teamName: formApi.state.values.name, teamKey: formApi.state.values.key }),
    },
    onSubmit: async ({ value, formApi }) => {
      setFormError(null);
      try {
        await api(`/api/v1/workspaces/${me.onboarding.workspaceId}/teams`, { body: value });
        await queryClient.fetchQuery({ ...meQuery, staleTime: 0 });
        await navigate({ to: "/onboarding/invite" });
      } catch (e) {
        setFormError(applyServerError(formApi.setFieldMeta, ["name", "key"] as const, e) || null);
      }
    },
  });

  useEffect(() => setDraft({ teamName: "Engineering", teamKey: "ENG" }), []);
  const key = useStore(form.store, (s) => s.values.key);

  return (
    <StepFrame
      step="team"
      title="Create your first team"
      description="Teams own their issues, workflow and cycles. You can add more teams later."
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
          <FieldGroup className="gap-5">
            <form.AppField
              name="name"
              listeners={{
                onChange: ({ value }) => {
                  if (!keyTouched.current) form.setFieldValue("key", suggestTeamKey(value));
                },
              }}
            >
              {(f) => <f.TextField label="Team name" autoFocus placeholder="Engineering" />}
            </form.AppField>
            <form.AppField name="key">
              {(f) => (
                <f.TextField
                  label="Team identifier"
                  placeholder="ENG"
                  maxLength={5}
                  autoCapitalize="characters"
                  spellCheck={false}
                  className="font-mono uppercase"
                  normalize={(v) => {
                    keyTouched.current = true;
                    return v.toUpperCase().replace(/[^A-Z0-9]/g, "");
                  }}
                  description={
                    <>
                      Issue IDs will look like{" "}
                      <span className="font-mono text-foreground">{key || "ENG"}-123</span>.
                    </>
                  }
                />
              )}
            </form.AppField>
            <FormAlert message={formError} />
          </FieldGroup>
          <form.SubmitButton className="mt-8">Create team</form.SubmitButton>
        </form.AppForm>
      </form>
    </StepFrame>
  );
}
