import { Button } from "@clyra/ui/components/button";
import { toast } from "@clyra/ui/components/sonner";
import { Spinner } from "@clyra/ui/components/spinner";
import { useQuery } from "@tanstack/react-query";
import { Building2 } from "lucide-react";
import { useState } from "react";
import { authClient } from "#/shared/lib/auth-client.ts";
import { configQuery } from "#/shared/lib/queries.ts";

/** Company sign-in (OIDC, SAML), one button per provider the server has. Nothing when it has none. */
export function SsoButtons({ redirect, primary }: { redirect: string; primary: boolean }) {
  const { data } = useQuery(configQuery);
  const [busy, setBusy] = useState<string | null>(null);

  const start = async (providerId: string) => {
    setBusy(providerId);
    // Come back through /login: it forwards a signed-in user, and explains an error (?error=…).
    const callbackURL = `/login?redirect=${encodeURIComponent(redirect)}`;
    const res = await authClient.signIn.sso({
      providerId,
      callbackURL,
      errorCallbackURL: callbackURL,
    });
    // On success the browser is already leaving; only errors return here.
    if (res.error) {
      toast.error("Couldn't reach your company's sign-in. Try again, or tell your admin.");
      setBusy(null);
    }
  };

  return data?.sso.map((p, i) => (
    <Button
      key={p.id}
      type="button"
      size="lg"
      variant={primary && i === 0 ? "default" : "outline"}
      className="w-full"
      disabled={busy !== null}
      onClick={() => void start(p.id)}
    >
      {busy === p.id ? <Spinner /> : <Building2 />}
      Continue with {p.name}
    </Button>
  ));
}
