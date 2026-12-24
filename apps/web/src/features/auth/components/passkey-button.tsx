import { Button } from "@clyra/ui/components/button";
import { toast } from "@clyra/ui/components/sonner";
import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { KeyRound } from "lucide-react";
import { useState } from "react";
import { authClient } from "#/shared/lib/auth-client.ts";
import { meQuery, stepPath } from "#/shared/lib/queries.ts";

/** Sign in with a passkey registered in Settings → Security & access (A2). */
export function PasskeyButton({ redirect }: { redirect?: string | undefined }) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  return (
    <Button
      type="button"
      size="lg"
      variant="outline"
      className="w-full"
      disabled={busy}
      onClick={async () => {
        setBusy(true);
        const res = await authClient.signIn.passkey();
        setBusy(false);
        if (res?.error) {
          // Closing the browser prompt isn't an error worth shouting about.
          if (!("code" in res.error && res.error.code === "AUTH_CANCELLED"))
            toast.error(res.error.message ?? "Couldn't sign in with a passkey");
          return;
        }
        const me = await queryClient.fetchQuery({ ...meQuery, staleTime: 0 });
        if (me) await navigate({ href: redirect ?? stepPath(me) });
      }}
    >
      <KeyRound />
      Continue with passkey
    </Button>
  );
}
