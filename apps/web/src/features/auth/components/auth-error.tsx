import { Button } from "@clyra/ui/components/button";
import { Input } from "@clyra/ui/components/input";
import { toast } from "@clyra/ui/components/sonner";
import { useQuery } from "@tanstack/react-query";
import { CircleAlert } from "lucide-react";
import { useState } from "react";
import { authClient } from "#/shared/lib/auth-client.ts";
import { configQuery } from "#/shared/lib/queries.ts";

const MESSAGES: Record<string, string> = {
  account_not_linked:
    "This email already has a Clyra account with a password. Sign in with your password, or verify your email below. After that, signing in with Google or SSO works too.",
  access_denied: "Sign-in was cancelled.",
  email_not_found: "Your sign-in provider didn't share an email address for this account.",
  invalid_token: "That link is invalid or has expired. Request a new one.",
  token_expired: "That link has expired. Request a new one.",
  signup_disabled: "Sign-up is by invitation only. Ask a workspace admin to invite you.",
  signup_invite_only: "Sign-up is by invitation only. Ask a workspace admin to invite you.",
  sso_domain_not_allowed:
    "Your email address isn't in a domain this server accepts for SSO. Ask your admin to add it.",
  unable_to_create_user: "Sign-up is by invitation only. Ask a workspace admin to invite you.",
};

/** Explains an auth error that arrived via redirect (?error=...). */
export function AuthError({ code }: { code: string }) {
  // Some provider errors arrive as words ("account not linked").
  const key = code.toLowerCase().replaceAll(" ", "_");
  const accountEmails = useQuery(configQuery).data?.accountEmails ?? true;
  const unlinked = key === "account_not_linked";
  const message =
    unlinked && !accountEmails
      ? "This email already has a Clyra account with a password. Sign in with your password."
      : (MESSAGES[key] ?? "Sign-in didn't work. Try again, or use another method.");
  return (
    <div
      role="alert"
      className="mb-5 flex flex-col gap-3 rounded-lg border border-destructive/20 bg-destructive/5 p-3 text-sm"
    >
      <div className="flex items-start gap-2.5">
        <CircleAlert className="mt-0.5 size-4 shrink-0 text-destructive" />
        <p>{message}</p>
      </div>
      {unlinked && accountEmails && <ResendVerification />}
    </div>
  );
}

function ResendVerification() {
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <form
      className="flex gap-2"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!email.includes("@")) return;
        setBusy(true);
        const res = await authClient.sendVerificationEmail({
          email: email.trim().toLowerCase(),
          callbackURL: "/",
        });
        setBusy(false);
        if (res.error) toast.error(res.error.message ?? "Couldn't send the email");
        else toast.success("Check your inbox for the verification link");
      }}
    >
      <Input
        type="email"
        aria-label="Email to verify"
        placeholder="you@company.com"
        value={email}
        onChange={(e) => setEmail(e.target.value)}
        className="h-8 bg-background"
      />
      <Button type="submit" size="sm" variant="outline" disabled={busy}>
        Send link
      </Button>
    </form>
  );
}
