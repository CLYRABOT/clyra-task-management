import { Button } from "@clyra/ui/components/button";
import { FieldGroup } from "@clyra/ui/components/field";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { z } from "zod";
import { FormAlert, useAppForm } from "#/shared/form/index.ts";
import { authClient } from "#/shared/lib/auth-client.ts";
import { configQuery, meQuery, stepPath } from "#/shared/lib/queries.ts";
import { EmailCodeForm, sendSignInCode } from "./email-code-form.tsx";
import { VerifyNotice } from "./verify-notice.tsx";

const schema = z.object({
  email: z.email("Enter a valid email"),
  password: z.string().min(8, "At least 8 characters").max(128, "At most 128 characters"),
});

type Props = {
  mode: "signin" | "signup";
  /** Where to go after auth (already validated by safeRedirect). */
  redirect?: string | undefined;
  initialEmail?: string | undefined;
};

/** Email + password form shared by sign-in and sign-up. */
export function CredentialsForm({ mode, redirect, initialEmail }: Props) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const config = useQuery(configQuery);
  const [formError, setFormError] = useState<string | null>(null);
  const [unverified, setUnverified] = useState<string | null>(null);
  const [codeSentTo, setCodeSentTo] = useState<string | null>(null);
  const [sendingCode, setSendingCode] = useState(false);
  const callbackURL = redirect ?? "/";

  const form = useAppForm({
    defaultValues: { email: initialEmail ?? "", password: "" },
    validators: { onSubmit: schema },
    onSubmit: async ({ value }) => {
      setFormError(null);
      const email = value.email.trim().toLowerCase();
      const res =
        mode === "signin"
          ? await authClient.signIn.email({ email, password: value.password, callbackURL })
          : // The real name is collected on the first onboarding step.
            await authClient.signUp.email({
              email,
              password: value.password,
              name: email.split("@")[0] ?? email,
              callbackURL,
            });
      if (res.error) {
        if (res.error.code === "EMAIL_NOT_VERIFIED") setUnverified(email);
        else setFormError(res.error.message ?? "Something went wrong. Try again.");
        return;
      }
      // Sign-up without a session means the server wants the email verified first.
      if (mode === "signup" && !res.data?.token) {
        setUnverified(email);
        return;
      }
      const me = await queryClient.fetchQuery({ ...meQuery, staleTime: 0 });
      if (me) await navigate({ href: redirect ?? stepPath(me) });
    },
  });

  if (unverified) return <VerifyNotice email={unverified} callbackURL={callbackURL} />;
  if (codeSentTo) return <EmailCodeForm email={codeSentTo} redirect={redirect} />;

  async function emailCode() {
    const email = form.state.values.email.trim().toLowerCase();
    if (!z.email().safeParse(email).success) {
      setFormError("Enter your email first, and we'll send you a sign-in code.");
      return;
    }
    setFormError(null);
    setSendingCode(true);
    const failed = await sendSignInCode(email);
    setSendingCode(false);
    if (failed) setFormError(failed);
    else setCodeSentTo(email);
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
                autoFocus={!initialEmail}
                readOnly={Boolean(initialEmail)}
                placeholder="you@company.com"
              />
            )}
          </form.AppField>
          <form.AppField name="password">
            {(f) => (
              <f.TextField
                label="Password"
                type="password"
                autoFocus={Boolean(initialEmail)}
                autoComplete={mode === "signin" ? "current-password" : "new-password"}
                placeholder={mode === "signup" ? "At least 8 characters" : "Your password"}
                labelAside={
                  mode === "signin" && (
                    <Link
                      to="/forgot-password"
                      className="text-xs text-muted-foreground hover:text-foreground"
                    >
                      Forgot password?
                    </Link>
                  )
                }
              />
            )}
          </form.AppField>
          {mode === "signup" && config.data?.signup === "invite-only" && !initialEmail && (
            <p className="text-xs text-muted-foreground">
              This server is invite-only. Use the email address your invitation was sent to.
            </p>
          )}
          <FormAlert message={formError} />
          <form.SubmitButton className="mt-1">
            {mode === "signin" ? "Sign in" : "Create account"}
          </form.SubmitButton>
          {mode === "signin" && config.data?.accountEmails && (
            <Button
              type="button"
              variant="outline"
              disabled={sendingCode}
              onClick={() => void emailCode()}
            >
              Email me a sign-in code
            </Button>
          )}
        </FieldGroup>
      </form.AppForm>
    </form>
  );
}

export function BackToMethods({ onClick }: { onClick: () => void }) {
  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      className="mt-3 w-full text-muted-foreground"
      onClick={onClick}
    >
      Use another method
    </Button>
  );
}
