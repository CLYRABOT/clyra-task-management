import {
  API_KEY_SCOPE_LABELS,
  API_KEY_SCOPES,
  type ApiKeyScope,
  type ApiKeyView,
} from "@clyra/domain";
import { Badge } from "@clyra/ui/components/badge";
import { Button } from "@clyra/ui/components/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@clyra/ui/components/dialog";
import { Input } from "@clyra/ui/components/input";
import { Label } from "@clyra/ui/components/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@clyra/ui/components/select";
import { Skeleton } from "@clyra/ui/components/skeleton";
import { toast } from "@clyra/ui/components/sonner";
import { Switch } from "@clyra/ui/components/switch";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Copy, KeySquare } from "lucide-react";
import { useState } from "react";
import { useTeams } from "#/features/issues/index.ts";
import { SettingsSection } from "#/shared/components/settings-frame.tsx";
import { ApiError } from "#/shared/lib/api.ts";
import { useCurrentWorkspace } from "#/shared/lib/use-workspace.ts";
import { apiKeysQuery, createApiKey, revokeApiKey } from "../data/api-keys.ts";
import { membersQuery } from "../data/members.ts";

const day = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });
const fmt = (iso: string) => day.format(new Date(iso));
const errorText = (e: unknown) => (e instanceof ApiError ? e.message : "Something went wrong");

const EXPIRY = [
  { value: "never", label: "Never", days: 0 },
  { value: "30", label: "30 days", days: 30 },
  { value: "90", label: "90 days", days: 90 },
  { value: "365", label: "1 year", days: 365 },
] as const;

function CreateKeyDialog({
  open,
  onOpenChange,
  isAdmin,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  isAdmin: boolean;
}) {
  const workspace = useCurrentWorkspace();
  const teams = useTeams(workspace.id);
  const queryClient = useQueryClient();
  const [label, setLabel] = useState("");
  const [scope, setScope] = useState<ApiKeyScope>("read");
  const [expiry, setExpiry] = useState<(typeof EXPIRY)[number]["value"]>("never");
  const [teamIds, setTeamIds] = useState<string[]>([]);
  const [secret, setSecret] = useState<string | null>(null);

  const reset = () => {
    setLabel("");
    setScope("read");
    setExpiry("never");
    setTeamIds([]);
    setSecret(null);
  };
  const create = useMutation({
    mutationFn: () => {
      const days = EXPIRY.find((e) => e.value === expiry)?.days ?? 0;
      return createApiKey(workspace.id, {
        label: label.trim(),
        scope,
        teamIds,
        expiresAt: days ? new Date(Date.now() + days * 86_400_000).toISOString() : undefined,
      });
    },
    onSuccess: (r) => {
      setSecret(r.secret);
      void queryClient.invalidateQueries({ queryKey: ["workspace-api-keys", workspace.id] });
    },
    onError: (e) => toast.error(errorText(e)),
  });
  const scopes = API_KEY_SCOPES.filter((s) => s !== "admin" || isAdmin);

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        onOpenChange(o);
        if (!o) reset();
      }}
    >
      <DialogContent>
        {secret ? (
          <>
            <DialogHeader>
              <DialogTitle>Copy your new key</DialogTitle>
              <DialogDescription>
                This is the only time it's shown. Store it somewhere safe, like a password manager.
              </DialogDescription>
            </DialogHeader>
            <div className="flex items-center gap-2">
              <Input aria-label="New API key" readOnly value={secret} className="font-mono" />
              <Button
                variant="outline"
                size="icon"
                aria-label="Copy key"
                onClick={() =>
                  void navigator.clipboard.writeText(secret).then(() => toast.success("Copied"))
                }
              >
                <Copy className="size-4" aria-hidden="true" />
              </Button>
            </div>
            <p className="text-[12px] text-muted-foreground">
              Send it as <code className="font-mono">Authorization: Bearer &lt;key&gt;</code> to{" "}
              <code className="font-mono">/api/v1</code>.
            </p>
            <DialogFooter>
              <Button onClick={() => onOpenChange(false)}>Done</Button>
            </DialogFooter>
          </>
        ) : (
          <form
            className="grid gap-4"
            onSubmit={(e) => {
              e.preventDefault();
              if (label.trim()) create.mutate();
            }}
          >
            <DialogHeader>
              <DialogTitle>New API key</DialogTitle>
              <DialogDescription>
                The key acts as you in {workspace.name}, limited to what you pick here.
              </DialogDescription>
            </DialogHeader>
            <div className="grid gap-1.5">
              <Label htmlFor="api-key-label">Name</Label>
              <Input
                id="api-key-label"
                value={label}
                maxLength={80}
                placeholder="e.g. CI pipeline"
                autoFocus
                onChange={(e) => setLabel(e.target.value)}
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="grid gap-1.5">
                <Label htmlFor="api-key-scope">Access</Label>
                <Select value={scope} onValueChange={(v) => setScope(v as ApiKeyScope)}>
                  <SelectTrigger id="api-key-scope">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {scopes.map((s) => (
                      <SelectItem key={s} value={s}>
                        {API_KEY_SCOPE_LABELS[s]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="api-key-expiry">Expires</Label>
                <Select value={expiry} onValueChange={(v) => setExpiry(v as typeof expiry)}>
                  <SelectTrigger id="api-key-expiry">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {EXPIRY.map((e) => (
                      <SelectItem key={e.value} value={e.value}>
                        {e.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
            <fieldset className="grid gap-1.5">
              <legend className="mb-1.5 text-sm font-medium">Teams</legend>
              <p className="text-[12px] text-muted-foreground">
                {teamIds.length ? "Only the selected teams." : "Every team you can see."}
              </p>
              <div className="flex flex-wrap gap-1.5">
                {teams.map((t) => {
                  const on = teamIds.includes(t.id);
                  return (
                    <Button
                      key={t.id}
                      type="button"
                      size="sm"
                      variant={on ? "secondary" : "outline"}
                      aria-pressed={on}
                      onClick={() =>
                        setTeamIds((ids) => (on ? ids.filter((i) => i !== t.id) : [...ids, t.id]))
                      }
                    >
                      {t.name}
                    </Button>
                  );
                })}
              </div>
            </fieldset>
            <DialogFooter>
              <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={!label.trim() || create.isPending}>
                Create key
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}

function KeyItem({ apiKey, owner }: { apiKey: ApiKeyView; owner: string | null }) {
  const workspace = useCurrentWorkspace();
  const teams = useTeams(workspace.id);
  const queryClient = useQueryClient();
  const revoke = useMutation({
    mutationFn: () => revokeApiKey(workspace.id, apiKey.id),
    onSuccess: () => {
      toast.success("API key revoked");
      void queryClient.invalidateQueries({ queryKey: ["workspace-api-keys", workspace.id] });
    },
    onError: (e) => toast.error(errorText(e)),
  });
  const teamNames = apiKey.teamIds
    ?.map((id) => teams.find((t) => t.id === id)?.name)
    .filter(Boolean)
    .join(", ");
  const expired = apiKey.expiresAt && Date.parse(apiKey.expiresAt) <= Date.now();
  return (
    <li className="flex items-center gap-3 px-4 py-3">
      <KeySquare className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-2">
          <span className="truncate text-[13px] font-medium">{apiKey.label}</span>
          <Badge variant="secondary">{API_KEY_SCOPE_LABELS[apiKey.scope]}</Badge>
          {expired && <Badge variant="destructive">Expired</Badge>}
        </span>
        <span className="block truncate text-[12px] text-muted-foreground">
          <code className="font-mono">{apiKey.prefix}…</code>
          {owner && ` · ${owner}`}
          {teamNames ? ` · ${teamNames}` : " · All teams"}
          {" · "}
          {apiKey.lastUsedAt ? `Last used ${fmt(apiKey.lastUsedAt)}` : "Never used"}
          {apiKey.expiresAt && !expired && ` · Expires ${fmt(apiKey.expiresAt)}`}
        </span>
      </span>
      <Button
        size="sm"
        variant="outline"
        aria-label={`Revoke ${apiKey.label}`}
        disabled={revoke.isPending}
        onClick={() => revoke.mutate()}
      >
        Revoke
      </Button>
    </li>
  );
}

/** Personal API keys for scripts and integrations, one workspace each. Admins can see everyone's. */
export function ApiKeysSection() {
  const workspace = useCurrentWorkspace();
  const isAdmin = workspace.role === "owner" || workspace.role === "admin";
  const [all, setAll] = useState(false);
  const [creating, setCreating] = useState(false);
  const { data, isPending } = useQuery(apiKeysQuery(workspace.id, all && isAdmin));
  const members = useQuery({ ...membersQuery(workspace.id), enabled: all && isAdmin });
  const ownerName = (id: string) =>
    all ? (members.data?.find((m) => m.principalId === id)?.name ?? null) : null;
  return (
    <SettingsSection
      title="Personal API keys"
      description={`Use the REST API from scripts and integrations. A key acts as you in ${workspace.name} and stops working if you leave or are suspended.`}
      actions={
        <Button variant="outline" size="sm" onClick={() => setCreating(true)}>
          New API key
        </Button>
      }
    >
      {isAdmin && (
        <div className="mb-3 flex items-center gap-2">
          <Switch id="api-keys-all" checked={all} onCheckedChange={setAll} />
          <Label htmlFor="api-keys-all" className="text-[13px] font-normal">
            Show every member's keys
          </Label>
        </div>
      )}
      {isPending ? (
        <Skeleton className="h-16 w-full" />
      ) : data?.length ? (
        <ul aria-label="API keys" className="divide-y rounded-lg border">
          {data.map((k) => (
            <KeyItem key={k.id} apiKey={k} owner={ownerName(k.principalId)} />
          ))}
        </ul>
      ) : (
        <p className="rounded-lg border px-4 py-6 text-center text-[13px] text-muted-foreground">
          No API keys yet.
        </p>
      )}
      <CreateKeyDialog open={creating} onOpenChange={setCreating} isAdmin={isAdmin} />
    </SettingsSection>
  );
}
