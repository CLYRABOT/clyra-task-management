import { profileSchema } from "@clyra/domain";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@clyra/ui/components/field";
import { Input } from "@clyra/ui/components/input";
import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { UserRound } from "lucide-react";
import { useState } from "react";
import { ImagePicker } from "#/shared/components/image-picker.tsx";
import { applyServerError, FormAlert, useAppForm } from "#/shared/form/index.ts";
import { api } from "#/shared/lib/api.ts";
import { initials, meQuery, stepPath } from "#/shared/lib/queries.ts";
import { useMe } from "#/shared/lib/use-me.ts";
import { StepFrame } from "../components/step-frame.tsx";
import { setDraft } from "../store.ts";

export function ProfileStep() {
  const me = useMe();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [formError, setFormError] = useState<string | null>(null);
  const seeded = me.onboarding.step !== "profile";
  const [first = "", ...rest] = seeded ? me.user.name.split(" ") : [];

  const form = useAppForm({
    defaultValues: {
      firstName: first,
      lastName: rest.join(" "),
      image: me.user.image,
      productUpdates: me.user.productUpdates,
    },
    validators: { onSubmit: profileSchema },
    listeners: {
      onChange: ({ formApi }) => {
        const v = formApi.state.values;
        setDraft({ firstName: v.firstName, lastName: v.lastName, image: v.image });
      },
    },
    onSubmit: async ({ value, formApi }) => {
      setFormError(null);
      try {
        await api("/api/v1/me/profile", { method: "PATCH", body: value });
        const next = await queryClient.fetchQuery({ ...meQuery, staleTime: 0 });
        if (next) await navigate({ href: stepPath(next) });
      } catch (e) {
        setFormError(
          applyServerError(formApi.setFieldMeta, ["firstName", "lastName"] as const, e) || null,
        );
      }
    },
  });

  return (
    <StepFrame
      step="profile"
      title="Let's get to know you"
      description="This is how teammates will see you across Clyra."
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
            <form.Subscribe selector={(s) => `${s.values.firstName} ${s.values.lastName}`}>
              {(fullName) => (
                <form.Field name="image">
                  {(field) => (
                    <ImagePicker
                      label="Upload photo"
                      value={field.state.value}
                      onChange={(url) => field.handleChange(url)}
                      fallback={
                        initials(fullName) || <UserRound className="size-6 text-muted-foreground" />
                      }
                    />
                  )}
                </form.Field>
              )}
            </form.Subscribe>
            <div className="grid gap-4 sm:grid-cols-2">
              <form.AppField name="firstName">
                {(f) => (
                  <f.TextField
                    label="First name"
                    autoComplete="given-name"
                    autoFocus
                    placeholder="Ada"
                  />
                )}
              </form.AppField>
              <form.AppField name="lastName">
                {(f) => (
                  <f.TextField
                    label="Last name"
                    autoComplete="family-name"
                    placeholder="Lovelace"
                  />
                )}
              </form.AppField>
            </div>
            <Field>
              <FieldLabel htmlFor="email">Email</FieldLabel>
              <Input id="email" value={me.user.email} readOnly disabled />
              <FieldDescription>You signed up with this address.</FieldDescription>
            </Field>
            <form.AppField name="productUpdates">
              {(f) => (
                <f.SwitchField
                  label="Product updates"
                  description="Occasional emails about new features. No marketing spam."
                />
              )}
            </form.AppField>
            <FormAlert message={formError} />
          </FieldGroup>
          <form.SubmitButton className="mt-8">Continue</form.SubmitButton>
        </form.AppForm>
      </form>
    </StepFrame>
  );
}
