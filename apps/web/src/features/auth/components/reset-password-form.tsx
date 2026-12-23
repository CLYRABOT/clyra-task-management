import { FieldGroup } from "@clyra/ui/components/field";
import { toast } from "@clyra/ui/components/sonner";
import { Link, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { z } from "zod";
import { FormAlert, useAppForm } from "#/shared/form/index.ts";
import { authClient } from "#/shared/lib/auth-client.ts";

const schema = z
  .object({
    password: z.string().min(8, "At least 8 characters").max(128, "At most 128 characters"),
    confirm: z.string(),
  })
  .refine((v) => v.password === v.confirm, { message: "Passwords don't match", path: ["confirm"] });

export function ResetPasswordForm({
  token,
  error,
}: {
  token?: string | undefined;
  error?: string | undefined;
}) {
  const navigate = useNavigate();
  const [formError, setFormError] = useState<string | null>(null);

  const form = useAppForm({
    defaultValues: { password: "", confirm: "" },
    validators: { onSubmit: schema },
    onSubmit: async ({ value }) => {
      setFormError(null);
      const res = await authClient.resetPassword({
        newPassword: value.password,
        token: token ?? "",
      });
      if (res.error) {
        setFormError(res.error.message ?? "Couldn't reset the password");
        return;
      }
      toast.success("Password updated. Sign in with your new password.");
      await navigate({ to: "/login" });
    },
  });

  if (!token || error) {
    return (
      <div className="flex flex-col gap-4 text-sm">
        <p className="rounded-md bg-destructive/10 px-3 py-2 text-destructive">
          This reset link is invalid or has expired.
        </p>
        <Link to="/forgot-password" className="font-medium text-primary hover:underline">
          Request a new link
        </Link>
      </div>
    );
  }

  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        void form.handleSubmit();
      }}
    >
      <form.AppForm>
        <FieldGroup className="gap-4">
          <form.AppField name="password">
            {(f) => (
              <f.TextField
                label="New password"
                type="password"
                autoComplete="new-password"
                autoFocus
                placeholder="At least 8 characters"
              />
            )}
          </form.AppField>
          <form.AppField name="confirm">
            {(f) => (
              <f.TextField label="Confirm password" type="password" autoComplete="new-password" />
            )}
          </form.AppField>
          <FormAlert message={formError} />
          <form.SubmitButton>Update password</form.SubmitButton>
        </FieldGroup>
      </form.AppForm>
    </form>
  );
}
