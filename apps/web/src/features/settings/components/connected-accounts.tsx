import { Button } from "@clyra/ui/components/button";
import { Skeleton } from "@clyra/ui/components/skeleton";
import { toast } from "@clyra/ui/components/sonner";
import { queryOptions, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { KeyRound, Link2 } from "lucide-react";
import { SettingsSection } from "#/shared/components/settings-frame.tsx";
import { authClient } from "#/shared/lib/auth-client.ts";
import { configQuery } from "#/shared/lib/queries.ts";
import { useCurrentWorkspace } from "#/shared/lib/use-workspace.ts";

type AccountRow = { id: string; providerId: string; accountId: string; createdAt: string | Date };

// Not "me…": the root route watches every query whose key starts with "me".
const accountsQuery = queryOptions({
  queryKey: ["account-providers"],
  queryFn: async () => {
    const res = await authClient.listAccounts();
    if (res.error) throw new Error(res.error.message ?? "Couldn't load connected accounts");
    return res.data as AccountRow[];
  },
});

const LABELS: Record<string, string> = { credential: "Email and password", google: "Google" };
const when = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });

/**
 * Sign-in providers linked to this account (P5). Better Auth refuses to unlink the last one, so
 * the account always keeps a way in (an emailed code works too).
 */
export function ConnectedAccounts() {
  const queryClient = useQueryClient();
  const workspace = useCurrentWorkspace();
  const config = useQuery(configQuery);
  const { data, isPending } = useQuery(accountsQuery);
  const unlink = useMutation({
    mutationFn: async (a: AccountRow) => {
      const res = await authClient.unlinkAccount({ accountId: a.accountId });
      if (res.error) throw new Error(res.error.message ?? "Couldn't disconnect");
    },
    onSuccess: () => {
      toast.success("Disconnected");
      void queryClient.invalidateQueries(accountsQuery);
    },
    onError: (e) => toast.error(e.message),
  });
  const hasGoogle = data?.some((a) => a.providerId === "google");
  const connectGoogle = async () => {
    const res = await authClient.linkSocial({
      provider: "google",
      callbackURL: `/${workspace.urlKey}/settings/account-security`,
    });
    if (res.error) toast.error(res.error.message ?? "Couldn't connect Google");
  };
  return (
    <SettingsSection
      title="Connected accounts"
      description="Ways you can sign in to this account."
      actions={
        config.data?.googleAuth && data && !hasGoogle ? (
          <Button variant="outline" size="sm" onClick={() => void connectGoogle()}>
            Connect Google
          </Button>
        ) : null
      }
    >
      {isPending ? (
        <Skeleton className="h-16 w-full" />
      ) : (
        <ul aria-label="Connected accounts" className="divide-y rounded-lg border">
          {data?.map((a) => {
            const sso = config.data?.sso.find((p) => p.id === a.providerId)?.name;
            const label = LABELS[a.providerId] ?? sso ?? a.providerId;
            const Icon = a.providerId === "credential" ? KeyRound : Link2;
            return (
              <li key={a.id} className="flex items-center gap-3 px-4 py-3">
                <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13px] font-medium">{label}</span>
                  <span className="block text-[12px] text-muted-foreground">
                    Connected {when.format(new Date(a.createdAt))}
                  </span>
                </span>
                <Button
                  size="sm"
                  variant="outline"
                  aria-label={`Disconnect ${label}`}
                  disabled={unlink.isPending || (data?.length ?? 0) < 2}
                  title={(data?.length ?? 0) < 2 ? "Your only sign-in method" : undefined}
                  onClick={() => unlink.mutate(a)}
                >
                  Disconnect
                </Button>
              </li>
            );
          })}
        </ul>
      )}
    </SettingsSection>
  );
}
