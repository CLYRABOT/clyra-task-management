import { Button } from "@clyra/ui/components/button";
import { Input } from "@clyra/ui/components/input";
import { Label } from "@clyra/ui/components/label";
import { toast } from "@clyra/ui/components/sonner";
import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { MailCheck } from "lucide-react";
import { useState } from "react";
import { FormAlert } from "#/shared/form/index.ts";
import { authClient } from "#/shared/lib/auth-client.ts";
import { meQuery, stepPath } from "#/shared/lib/queries.ts";

/** Ask the server to email a sign-in code (and a link carrying it) to `email`. */
export async function sendSignInCode(email: string): Promise<string | null> {
  const res = await authClient.emailOtp.sendVerificationOtp({ email, type: "sign-in" });
  return res.error ? (res.error.message ?? "Couldn't send the email. Try again.") : null;
}

/** Sign in with an emailed code; on success, continue to where the user was going. */
export function useCodeSignIn(redirect: string | undefined) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  return async (email: string, code: string): Promise<string | null> => {
    const res = await authClient.signIn.emailOtp({ email, otp: code });
    if (res.error) return res.error.message ?? "That code didn't work. Request a new one.";
    const me = await queryClient.fetchQuery({ ...meQuery, staleTime: 0 });
    if (me) await navigate({ href: redirect ?? stepPath(me) });
    return null;
  };
}

/** After "Email me a sign-in code": type the 6-digit code, or open the link in the email. */
export function EmailCodeForm({
  email,
  redirect,
}: {
  email: string;
  redirect?: string | undefined;
}) {
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const signIn = useCodeSignIn(redirect);
  return (
    <form
      noValidate
      className="flex flex-col gap-4"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!/^\d{6}$/.test(code)) {
          setError("Enter the 6-digit code from the email");
          return;
        }
        setBusy(true);
        setError(await signIn(email, code));
        setBusy(false);
      }}
    >
      <div className="flex items-start gap-3 rounded-lg border bg-subtle p-4 text-sm">
        <MailCheck className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden="true" />
        <p>
          We sent a sign-in link and code to <span className="font-medium">{email}</span>. Open the
          link, or enter the code below. Both expire in 10 minutes.
        </p>
      </div>
      <div className="flex flex-col gap-2">
        <Label htmlFor="sign-in-code">Code</Label>
        <Input
          id="sign-in-code"
          inputMode="numeric"
          autoComplete="one-time-code"
          autoFocus
          maxLength={6}
          placeholder="123456"
          className="text-center font-mono text-lg tracking-[0.4em]"
          value={code}
          onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
        />
      </div>
      <FormAlert message={error} />
      <Button type="submit" size="lg" disabled={busy}>
        Sign in
      </Button>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className="text-muted-foreground"
        disabled={busy}
        onClick={async () => {
          const failed = await sendSignInCode(email);
          if (failed) toast.error(failed);
          else toast.success("New code sent");
        }}
      >
        Send a new code
      </Button>
    </form>
  );
}
