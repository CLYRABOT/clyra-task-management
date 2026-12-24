import { Badge } from "@clyra/ui/components/badge";
import { Button } from "@clyra/ui/components/button";
import { Skeleton } from "@clyra/ui/components/skeleton";
import { toast } from "@clyra/ui/components/sonner";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronDown, Monitor, Smartphone } from "lucide-react";
import { useState } from "react";
import { SettingsFrame, SettingsSection } from "#/shared/components/settings-frame.tsx";
import { ApiError } from "#/shared/lib/api.ts";
import { ApiKeysSection } from "../components/api-keys-section.tsx";
import { ConnectedAccounts } from "../components/connected-accounts.tsx";
import { PasskeysSection } from "../components/passkeys-section.tsx";
import {
  revokeOtherSessions,
  revokeSession,
  type SessionRow,
  sessionsQuery,
} from "../data/sessions.ts";

const when = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });
const fmt = (iso: string) => when.format(new Date(iso));
const errorText = (e: unknown) => (e instanceof ApiError ? e.message : "Something went wrong");

function Session({ session }: { session: SessionRow }) {
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const revoke = useMutation({
    mutationFn: () => revokeSession(session.id),
    onSuccess: () => {
      toast.success("Session revoked");
      void queryClient.invalidateQueries(sessionsQuery);
    },
    onError: (e) => toast.error(errorText(e)),
  });
  const Icon = session.os === "iOS" || session.os === "Android" ? Smartphone : Monitor;
  const detailsId = `session-${session.id}`;
  return (
    <li className="px-4 py-3">
      <div className="flex items-center gap-3">
        <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        <button
          type="button"
          className="flex min-w-0 flex-1 items-center gap-2 text-left outline-none focus-visible:underline"
          aria-expanded={open}
          aria-controls={detailsId}
          onClick={() => setOpen((o) => !o)}
        >
          <span className="min-w-0">
            <span className="flex items-center gap-2">
              <span className="truncate text-[13px] font-medium">{session.label}</span>
              {session.current && <Badge variant="secondary">This device</Badge>}
            </span>
            <span className="block truncate text-[12px] text-muted-foreground">
              {session.ipAddress ?? "Unknown IP"} · Active {fmt(session.lastActiveAt)}
            </span>
          </span>
          <ChevronDown
            className={`ml-auto size-4 shrink-0 text-muted-foreground transition-transform ${open ? "rotate-180" : ""}`}
            aria-hidden="true"
          />
        </button>
        {!session.current && (
          <Button
            variant="outline"
            size="sm"
            disabled={revoke.isPending}
            onClick={() => revoke.mutate()}
            aria-label={`Revoke ${session.label}`}
          >
            Revoke
          </Button>
        )}
      </div>
      {open && (
        <dl
          id={detailsId}
          className="mt-3 ml-7 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-[12px]"
        >
          <dt className="text-muted-foreground">Signed in</dt>
          <dd>{fmt(session.createdAt)}</dd>
          <dt className="text-muted-foreground">Last active</dt>
          <dd>{fmt(session.lastActiveAt)}</dd>
          <dt className="text-muted-foreground">IP address</dt>
          <dd>{session.ipAddress ?? "Unknown"}</dd>
          <dt className="text-muted-foreground">Browser</dt>
          <dd className="break-all">{session.userAgent ?? "Unknown"}</dd>
        </dl>
      )}
    </li>
  );
}

export function AccountSecurityPage() {
  const queryClient = useQueryClient();
  const { data: sessions, isPending } = useQuery(sessionsQuery);
  const others = sessions?.filter((s) => !s.current).length ?? 0;
  const revokeOthers = useMutation({
    mutationFn: revokeOtherSessions,
    onSuccess: (r) => {
      toast.success(r.revoked === 1 ? "1 session revoked" : `${r.revoked} sessions revoked`);
      void queryClient.invalidateQueries(sessionsQuery);
    },
    onError: (e) => toast.error(errorText(e)),
  });
  return (
    <SettingsFrame title="Security & access">
      <SettingsSection
        title="Sessions"
        description="Devices signed in to your account. Sessions you don't use for 30 days end on their own."
        actions={
          others > 0 ? (
            <Button
              variant="outline"
              size="sm"
              disabled={revokeOthers.isPending}
              onClick={() => revokeOthers.mutate()}
            >
              Revoke all other sessions
            </Button>
          ) : null
        }
      >
        {isPending ? (
          <Skeleton className="h-24 w-full" />
        ) : (
          <ul aria-label="Sessions" className="divide-y rounded-lg border">
            {sessions?.map((s) => (
              <Session key={s.id} session={s} />
            ))}
          </ul>
        )}
      </SettingsSection>
      <PasskeysSection />
      <ConnectedAccounts />
      <ApiKeysSection />
    </SettingsFrame>
  );
}
