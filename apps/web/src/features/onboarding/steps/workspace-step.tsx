import { slugify, type WorkspaceInput, workspaceSchema } from "@clyra/domain";
import { Button } from "@clyra/ui/components/button";
import { FieldDescription, FieldGroup, FieldSeparator } from "@clyra/ui/components/field";
import { Spinner } from "@clyra/ui/components/spinner";
import { useStore } from "@tanstack/react-form";
import { useDebouncedValue } from "@tanstack/react-pacer";
import { queryOptions, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { Building2, CircleCheck, CircleX } from "lucide-react";
import { useRef, useState } from "react";
import { JoinWorkspaces } from "#/features/invitations/index.ts";
import { ImagePicker } from "#/shared/components/image-picker.tsx";
import { applyServerError, FormAlert, useAppForm } from "#/shared/form/index.ts";
import { api } from "#/shared/lib/api.ts";
import { initials, meQuery, stepPath } from "#/shared/lib/queries.ts";
import { useMe } from "#/shared/lib/use-me.ts";
import { StepFrame } from "../components/step-frame.tsx";
import { setDraft } from "../store.ts";

type UrlCheck =
  { available: true; key: string } | { available: false; reason: string; suggestion?: string };

const urlCheckQuery = (key: string) =>
  queryOptions({
    queryKey: ["workspace-url", key],
    queryFn: () => api<UrlCheck>(`/api/v1/workspaces/check-url?key=${encodeURIComponent(key)}`),
    staleTime: 15_000,
  });

const host = typeof window === "undefined" ? "clyra.app/" : `${window.location.host}/`;

/** The URL field's availability line: checking, available, or taken with a suggestion. */
function UrlStatus({
  pending,
  check,
  onUse,
}: {
  pending: boolean;
  check: UrlCheck | undefined;
  onUse: (suggestion: string) => void;
}) {
  if (pending)
    return (
      <FieldDescription className="flex items-center gap-1.5">
        <Spinner className="size-3" /> Checking availability…
      </FieldDescription>
    );
  if (!check) return null;
  if (check.available)
    return (
      <FieldDescription className="flex items-center gap-1.5 text-success">
        <CircleCheck className="size-3.5" /> {host}
        {check.key} is available
      </FieldDescription>
    );
  const { suggestion } = check;
  return (
    <FieldDescription className="flex flex-wrap items-center gap-1.5 text-destructive">
      <CircleX className="size-3.5" /> {check.reason}
      {suggestion && (
        <Button
          type="button"
          variant="link"
          size="xs"
          className="h-auto px-0 text-sm"
          onClick={() => onUse(suggestion)}
        >
          Use {suggestion}
        </Button>
      )}
    </FieldDescription>
  );
}

export function WorkspaceStep() {
  const me = useMe();
  // No workspace is open yet, so no live connection: ask often enough to feel live.
  useQuery({ ...meQuery, refetchInterval: 5_000 });
  const invited = me.pendingInvitations.length > 0;
  const { another } = useSearch({ strict: false }) as { another?: boolean };
  const home = me.workspaces[0] ? `/${me.workspaces[0].urlKey}` : null;
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [formError, setFormError] = useState<string | null>(null);
  // Keep deriving the URL from the name until the user edits the URL themselves.
  const keyTouched = useRef(false);

  const form = useAppForm({
    defaultValues: { name: "", urlKey: "", logoUrl: null } as WorkspaceInput,
    validators: { onSubmit: workspaceSchema },
    listeners: {
      onChange: ({ formApi }) => {
        const v = formApi.state.values;
        setDraft({ workspaceName: v.name, urlKey: v.urlKey, logoUrl: v.logoUrl });
      },
    },
    onSubmit: async ({ value, formApi }) => {
      setFormError(null);
      try {
        await api("/api/v1/workspaces", { body: value });
        const me = await queryClient.fetchQuery({ ...meQuery, staleTime: 0 });
        // A second workspace starts empty: its owner creates the first team in settings.
        if (another) await navigate({ href: `/${value.urlKey}/settings/teams` });
        else if (me) await navigate({ href: stepPath(me) });
      } catch (e) {
        setFormError(
          applyServerError(formApi.setFieldMeta, ["name", "urlKey"] as const, e) || null,
        );
      }
    },
  });

  const urlKey = useStore(form.store, (s) => s.values.urlKey);
  const name = useStore(form.store, (s) => s.values.name);
  const [debouncedKey] = useDebouncedValue(urlKey, { wait: 300 });
  const check = useQuery({ ...urlCheckQuery(debouncedKey), enabled: debouncedKey.length >= 3 });
  const pending = urlKey !== debouncedKey || check.isFetching;

  // Null leaves room for the field's description.
  const status =
    urlKey.length < 3 || (!pending && !check.data) ? null : (
      <UrlStatus
        pending={pending}
        check={check.data}
        onUse={(suggestion) => form.setFieldValue("urlKey", suggestion)}
      />
    );

  return (
    <StepFrame
      step="workspace"
      back={another && home ? home : "/onboarding/profile"}
      title={
        another
          ? "Create or join a workspace"
          : invited
            ? "Join your team"
            : "Create your workspace"
      }
      description={
        invited
          ? "Join a workspace you've been invited to, or start a new one."
          : "A workspace is home for your company's teams, issues and projects."
      }
    >
      {invited && (
        <>
          <JoinWorkspaces invitations={me.pendingInvitations} email={me.user.email} />
          <FieldSeparator className="my-6">or create a new workspace</FieldSeparator>
        </>
      )}
      <form
        noValidate
        className="flex flex-1 flex-col"
        onSubmit={(e) => {
          e.preventDefault();
          void form.handleSubmit();
        }}
      >
        <form.AppForm>
          <FieldGroup className="gap-5">
            <form.Field name="logoUrl">
              {(field) => (
                <ImagePicker
                  shape="square"
                  label="Upload logo"
                  hint="Square image, at least 128 × 128 px"
                  value={field.state.value}
                  onChange={(url) => field.handleChange(url)}
                  fallback={
                    initials(name).slice(0, 1) || (
                      <Building2 className="size-6 text-muted-foreground" />
                    )
                  }
                />
              )}
            </form.Field>
            <form.AppField
              name="name"
              listeners={{
                onChange: ({ value }) => {
                  if (!keyTouched.current) form.setFieldValue("urlKey", slugify(value));
                },
              }}
            >
              {(f) => (
                <f.TextField
                  label="Workspace name"
                  autoComplete="organization"
                  autoFocus={!invited}
                  placeholder="Acme Inc."
                />
              )}
            </form.AppField>
            <form.AppField name="urlKey">
              {(f) => (
                <f.TextField
                  label="Workspace URL"
                  prefix={host}
                  placeholder="acme"
                  autoCapitalize="none"
                  spellCheck={false}
                  normalize={(v) => {
                    keyTouched.current = true;
                    return v.toLowerCase().replace(/[^a-z0-9-]/g, "");
                  }}
                  description="Lowercase letters, numbers and dashes."
                  status={status}
                />
              )}
            </form.AppField>
            <FormAlert message={formError} />
          </FieldGroup>
          <form.SubmitButton className="mt-8">Create workspace</form.SubmitButton>
        </form.AppForm>
      </form>
    </StepFrame>
  );
}
