import {
  LOGIN_METHOD_LABELS,
  LOGIN_METHODS,
  type LoginMethod,
  type TeamCreation,
  type WorkspaceSecurity,
} from "@clyra/domain";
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
import { type ReactNode, useState } from "react";
import { SettingsFrame, SettingsSection } from "#/shared/components/settings-frame.tsx";
import { ApiError, api } from "#/shared/lib/api.ts";
import { meQuery } from "#/shared/lib/queries.ts";
import { useCurrentWorkspace } from "#/shared/lib/use-workspace.ts";
import { AdminOnly } from "../components/admin-only.tsx";
import { securityQuery, updateSecurity } from "../data/security.ts";

function Row({
  id,
  label,
  hint,
  children,
}: {
  id: string;
  label: string;
  hint?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="flex items-center justify-between gap-4 px-4 py-3">
      <div>
        <label htmlFor={id} className="text-[13px] font-medium">
          {label}
        </label>
        {hint && <p className="text-[12px] text-muted-foreground">{hint}</p>}
      </div>
      {children}
    </div>
  );
}

function Security() {
  const workspace = useCurrentWorkspace();
  const queryClient = useQueryClient();
  const query = useQuery(securityQuery(workspace.id));
  const save = useMutation({
    mutationFn: (patch: Partial<WorkspaceSecurity>) => updateSecurity(workspace.id, patch),
    onSuccess: (security) => {
      queryClient.setQueryData(securityQuery(workspace.id).queryKey, security);
      toast.success("Security settings saved");
    },
    onError: (e) =>
      toast.error(e instanceof ApiError ? e.message : "Could not save security settings"),
  });
  const s = query.data;
  const allowed = s?.allowedLoginMethods ?? null;
  const toggleMethod = (m: LoginMethod, on: boolean) => {
    const next = LOGIN_METHODS.filter((x) => (x === m ? on : (allowed ?? []).includes(x)));
    if (next.length === 0) {
      toast.error("Allow at least one sign-in method");
      return;
    }
    save.mutate({ allowedLoginMethods: next });
  };
  return (
    <SettingsFrame title="Security" description="Control how members sign in to this workspace.">
      <SettingsSection
        title="Sign-in methods"
        description="Owners can always sign in any way, so the workspace can't be locked. Guests are exempt, because they were invited directly."
      >
        {!s ? (
          <Skeleton className="h-40" />
        ) : (
          <div className="divide-y rounded-lg border">
            <Row
              id="sec-restrict"
              label="Restrict sign-in methods"
              hint="Members who signed in another way are asked to sign in again."
            >
              <Switch
                id="sec-restrict"
                checked={allowed !== null}
                disabled={save.isPending}
                onCheckedChange={(on) =>
                  save.mutate({ allowedLoginMethods: on ? [...LOGIN_METHODS] : null })
                }
              />
            </Row>
            {allowed !== null && (
              <>
                {LOGIN_METHODS.map((m) => (
                  <Row key={m} id={`sec-method-${m}`} label={LOGIN_METHOD_LABELS[m]}>
                    <Switch
                      id={`sec-method-${m}`}
                      checked={allowed.includes(m)}
                      disabled={save.isPending}
                      onCheckedChange={(on) => toggleMethod(m, on)}
                    />
                  </Row>
                ))}
                <Row
                  id="sec-admins"
                  label="Admins may use any method"
                  hint="Turn off to hold admins to the same rule as members."
                >
                  <Switch
                    id="sec-admins"
                    checked={s.adminsBypassLoginRestriction}
                    disabled={save.isPending}
                    onCheckedChange={(on) => save.mutate({ adminsBypassLoginRestriction: on })}
                  />
                </Row>
              </>
            )}
          </div>
        )}
      </SettingsSection>
      <TeamCreationSection />
    </SettingsFrame>
  );
}

export function SecurityPage() {
  return (
    <AdminOnly title="Security">
      <Security />
    </AdminOnly>
  );
}

/** Who may create teams (T5). Lives with the feature switches, which every member reads from /me. */
function TeamCreationSection() {
  const workspace = useCurrentWorkspace();
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(false);
  const save = async (teamCreation: TeamCreation) => {
    setBusy(true);
    try {
      await api(`/api/v1/workspaces/${workspace.id}/features`, {
        method: "PATCH",
        body: { teamCreation },
      });
      await queryClient.fetchQuery({ ...meQuery, staleTime: 0 });
      toast.success("Security settings saved");
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : "Could not save security settings");
    } finally {
      setBusy(false);
    }
  };
  return (
    <SettingsSection title="Teams">
      <div className="rounded-lg border">
        <div className="flex flex-wrap items-center justify-between gap-4 px-4 py-3">
          <div>
            <p id="sec-team-creation" className="text-[13px] font-medium">
              Who can create teams
            </p>
            <p className="text-[12px] text-muted-foreground">
              Guests never can. Everyone can still join open teams.
            </p>
          </div>
          <Select
            value={workspace.features.teamCreation}
            disabled={busy}
            onValueChange={(v) => void save(v as TeamCreation)}
          >
            <SelectTrigger aria-labelledby="sec-team-creation" className="w-56 text-[13px]">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="members">All members</SelectItem>
              <SelectItem value="admins">Only admins</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </div>
    </SettingsSection>
  );
}
