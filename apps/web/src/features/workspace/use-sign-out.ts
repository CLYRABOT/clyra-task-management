import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { clearLocalDocs, disposeEngines } from "#/features/issues/index.ts";
import { authClient } from "#/shared/lib/auth-client.ts";

export function useSignOut() {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  return async () => {
    await authClient.signOut();
    // Nothing of this account stays in the browser: sync replicas and local document copies.
    await disposeEngines();
    await clearLocalDocs();
    queryClient.clear();
    await navigate({ to: "/login" });
  };
}
