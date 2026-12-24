import { parseUserAgent } from "@clyra/domain";
import { Button } from "@clyra/ui/components/button";
import { Input } from "@clyra/ui/components/input";
import { Skeleton } from "@clyra/ui/components/skeleton";
import { toast } from "@clyra/ui/components/sonner";
import { queryOptions, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { KeyRound } from "lucide-react";
import { useState } from "react";
import { SettingsSection } from "#/shared/components/settings-frame.tsx";
import { authClient } from "#/shared/lib/auth-client.ts";

type PasskeyRow = { id: string; name?: string | null; createdAt: string | Date };

const unwrap = <T,>(res: { data: T | null; error: { message?: string } | null }): T => {
  if (res.error) throw new Error(res.error.message ?? "Something went wrong");
  return res.data as T;
};

// Not "me…": the root route watches every query whose key starts with "me".
const passkeysQuery = queryOptions({
  queryKey: ["account-passkeys"],
  queryFn: async () => unwrap(await authClient.passkey.listUserPasskeys()) as PasskeyRow[],
});

const when = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });

function PasskeyItem({ passkey }: { passkey: PasskeyRow }) {
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(passkey.name ?? "");
  const label = passkey.name || "Passkey";
  const refresh = () => queryClient.invalidateQueries(passkeysQuery);
  const rename = useMutation({
    mutationFn: async () =>
      unwrap(await authClient.passkey.updatePasskey({ id: passkey.id, name: name.trim() })),
    onSuccess: () => {
      setEditing(false);
      void refresh();
    },
    onError: (e) => toast.error(e.message),
  });
  const remove = useMutation({
    mutationFn: async () => unwrap(await authClient.passkey.deletePasskey({ id: passkey.id })),
    onSuccess: () => {
      toast.success("Passkey removed");
      void refresh();
    },
    onError: (e) => toast.error(e.message),
  });
  return (
    <li className="flex items-center gap-3 px-4 py-3">
      <KeyRound className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
      {editing ? (
        <form
          className="flex flex-1 items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (name.trim()) rename.mutate();
          }}
        >
          <Input
            aria-label="Passkey name"
            value={name}
            maxLength={64}
            autoFocus
            className="h-8"
            onChange={(e) => setName(e.target.value)}
          />
          <Button type="submit" size="sm" disabled={rename.isPending || !name.trim()}>
            Save
          </Button>
          <Button type="button" size="sm" variant="ghost" onClick={() => setEditing(false)}>
            Cancel
          </Button>
        </form>
      ) : (
        <>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[13px] font-medium">{label}</span>
            <span className="block text-[12px] text-muted-foreground">
              Added {when.format(new Date(passkey.createdAt))}
            </span>
          </span>
          <Button
            size="sm"
            variant="ghost"
            aria-label={`Rename ${label}`}
            onClick={() => setEditing(true)}
          >
            Rename
          </Button>
          <Button
            size="sm"
            variant="outline"
            aria-label={`Remove ${label}`}
            disabled={remove.isPending}
            onClick={() => remove.mutate()}
          >
            Remove
          </Button>
        </>
      )}
    </li>
  );
}

/** Passkeys on this account: sign in with a fingerprint, face or security key instead of a password. */
export function PasskeysSection() {
  const queryClient = useQueryClient();
  const { data, isPending } = useQuery(passkeysQuery);
  const add = useMutation({
    mutationFn: async () => {
      const res = await authClient.passkey.addPasskey({
        name: parseUserAgent(navigator.userAgent).label,
      });
      if (res?.error) throw new Error(res.error.message ?? "Couldn't add the passkey");
    },
    onSuccess: () => {
      toast.success("Passkey added");
      void queryClient.invalidateQueries(passkeysQuery);
    },
    onError: (e) => toast.error(e.message),
  });
  return (
    <SettingsSection
      title="Passkeys"
      description="Sign in with your fingerprint, face, screen lock or a security key instead of a password."
      actions={
        <Button variant="outline" size="sm" disabled={add.isPending} onClick={() => add.mutate()}>
          Add passkey
        </Button>
      }
    >
      {isPending ? (
        <Skeleton className="h-16 w-full" />
      ) : data?.length ? (
        <ul aria-label="Passkeys" className="divide-y rounded-lg border">
          {data.map((p) => (
            <PasskeyItem key={p.id} passkey={p} />
          ))}
        </ul>
      ) : (
        <p className="rounded-lg border px-4 py-6 text-center text-[13px] text-muted-foreground">
          No passkeys yet.
        </p>
      )}
    </SettingsSection>
  );
}
