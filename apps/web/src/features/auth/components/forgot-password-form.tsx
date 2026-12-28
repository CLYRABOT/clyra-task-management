import { FieldGroup } from "@clyra/ui/components/field";
import { useQuery } from "@tanstack/react-query";
import { MailCheck } from "lucide-react";
import { useState } from "react";
import { z } from "zod";
import { FormAlert, useAppForm } from "#/shared/form/index.ts";
import { authClient } from "#/shared/lib/auth-client.ts";
import { configQuery } from "#/shared/lib/queries.ts";

const schema = z.object({ email: z.email("Enter a valid email") });

/** Requests a reset link. The reply never reveals whether the address has an account. */
export function ForgotPasswordForm() {
  const accountEmails = useQuery(configQuery).data?.accountEmails ?? true;
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const form = useAppForm({
    defaultValues: { email: "" },
    validators: { onSubmit: schema },
    onSubmit: async ({ value }) => {
      setError(null);
      const email = value.email.trim().toLowerCase();
      const res = await authClient.requestPasswordReset({
        email,
        redirectTo: `${window.location.origin}/reset-password`,
      });
      if (res.error) setError(res.error.message ?? "Couldn't send the email. Try again.");
      else setSentTo(email);
    },
  });

  if (sentTo) {
    return (
      <div className="flex items-start gap-3 rounded-lg border bg-subtle p-4 text-sm">
        <MailCheck className="mt-0.5 size-4 shrink-0 text-primary" />
        <p>
          If an account exists for <span className="font-medium">{sentTo}</span>,{" "}
          {accountEmails
            ? "a reset link is on its way. It expires in 1 hour."
            : "a reset link is now in the server log. Ask the person who runs this server to send it to you within 1 hour."}
        </p>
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
          <form.AppField name="email">
            {(f) => (
              <f.TextField
                label="Email"
                type="email"
                autoComplete="email"
                autoFocus
                placeholder="you@company.com"
              />
            )}
          </form.AppField>
          <FormAlert message={error} />
          <form.SubmitButton>
            {accountEmails ? "Send reset link" : "Create reset link"}
          </form.SubmitButton>
        </FieldGroup>
      </form.AppForm>
    </form>
  );
}
