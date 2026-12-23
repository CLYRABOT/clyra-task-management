import { Button } from "@clyra/ui/components/button";
import { toast } from "@clyra/ui/components/sonner";
import { MailCheck } from "lucide-react";
import { useState } from "react";
import { authClient } from "#/shared/lib/auth-client.ts";

/** Shown after sign-up when the server requires a verified email before signing in. */
export function VerifyNotice({ email, callbackURL }: { email: string; callbackURL: string }) {
  const [busy, setBusy] = useState(false);
  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-start gap-3 rounded-lg border bg-subtle p-4 text-sm">
        <MailCheck className="mt-0.5 size-4 shrink-0 text-primary" />
        <p>
          We sent a verification link to <span className="font-medium">{email}</span>. Open it to
          finish signing in.
        </p>
      </div>
      <Button
        variant="outline"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          const res = await authClient.sendVerificationEmail({ email, callbackURL });
          setBusy(false);
          if (res.error) toast.error(res.error.message ?? "Couldn't send the email");
          else toast.success("Verification email sent");
        }}
      >
        Resend email
      </Button>
    </div>
  );
}
