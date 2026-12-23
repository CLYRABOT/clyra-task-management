import { Button } from "@clyra/ui/components/button";
import { toast } from "@clyra/ui/components/sonner";
import { Spinner } from "@clyra/ui/components/spinner";
import { Tooltip, TooltipContent, TooltipTrigger } from "@clyra/ui/components/tooltip";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { authClient } from "#/shared/lib/auth-client.ts";
import { configQuery } from "#/shared/lib/queries.ts";

function GoogleIcon() {
  return (
    <svg viewBox="0 0 24 24" className="size-4" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M23.5 12.27c0-.85-.08-1.67-.22-2.45H12v4.64h6.45a5.5 5.5 0 0 1-2.4 3.62v3h3.88c2.27-2.1 3.57-5.18 3.57-8.81z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.24 0 5.96-1.07 7.95-2.9l-3.88-3.02c-1.08.72-2.45 1.15-4.07 1.15-3.13 0-5.78-2.11-6.73-4.95H1.27v3.1A12 12 0 0 0 12 24z"
      />
      <path
        fill="#FBBC05"
        d="M5.27 14.28a7.2 7.2 0 0 1 0-4.56v-3.1H1.27a12 12 0 0 0 0 10.76l4-3.1z"
      />
      <path
        fill="#EA4335"
        d="M12 4.77c1.76 0 3.35.6 4.6 1.8l3.44-3.44A11.5 11.5 0 0 0 12 0 12 12 0 0 0 1.27 6.62l4 3.1C6.22 6.88 8.87 4.77 12 4.77z"
      />
    </svg>
  );
}

/** Google OAuth. Disabled (with an explanation) when the server has no Google credentials. */
export function GoogleButton({ callbackURL, primary }: { callbackURL: string; primary?: boolean }) {
  const config = useQuery(configQuery);
  const [busy, setBusy] = useState(false);
  const enabled = Boolean(config.data?.googleAuth);

  const button = (
    <Button
      type="button"
      size="lg"
      variant={primary && enabled ? "default" : "outline"}
      className="w-full"
      disabled={!enabled || busy}
      onClick={async () => {
        setBusy(true);
        const res = await authClient.signIn.social({ provider: "google", callbackURL });
        // On success the browser is redirected to Google; only errors return here.
        if (res?.error) toast.error(res.error.message ?? "Couldn't start Google sign-in");
        setBusy(false);
      }}
    >
      {busy ? <Spinner /> : <GoogleIcon />}
      Continue with Google
    </Button>
  );

  if (enabled || config.isPending) return button;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        {/* span: disabled buttons don't fire pointer events, so the tooltip needs a wrapper */}
        <span className="block w-full">{button}</span>
      </TooltipTrigger>
      <TooltipContent>Google sign-in isn't enabled on this server</TooltipContent>
    </Tooltip>
  );
}
