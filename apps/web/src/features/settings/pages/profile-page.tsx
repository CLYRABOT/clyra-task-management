import { profileSchema, usernameSchema } from "@clyra/domain";
import { Button } from "@clyra/ui/components/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@clyra/ui/components/dialog";
import { FieldDescription, FieldGroup } from "@clyra/ui/components/field";
import { toast } from "@clyra/ui/components/sonner";
import { Spinner } from "@clyra/ui/components/spinner";
import { useDebouncedValue } from "@tanstack/react-pacer";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useStore } from "@tanstack/react-store";
import { CircleCheck, CircleX, UserRound } from "lucide-react";
import { type ReactNode, useState } from "react";
import { ImagePicker } from "#/shared/components/image-picker.tsx";
import { SettingsFrame, SettingsSection } from "#/shared/components/settings-frame.tsx";
import { applyServerError, FormAlert, useAppForm } from "#/shared/form/index.ts";
import { ApiError, api } from "#/shared/lib/api.ts";
import { initials, meQuery } from "#/shared/lib/queries.ts";
import { useMe } from "#/shared/lib/use-me.ts";
import { useCurrentWorkspace } from "#/shared/lib/use-workspace.ts";
import { ChangeEmail } from "../components/change-email.tsx";
import { leaveWorkspace, saveUsername, usernameCheckQuery } from "../data/account.ts";

const refetchMe = (queryClient: ReturnType<typeof useQueryClient>) =>
  queryClient.fetchQuery({ ...meQuery, staleTime: 0 });

function ProfileForm() {
  const me = useMe();
  const queryClient = useQueryClient();
  const [formError, setFormError] = useState<string | null>(null);
  const [first = "", ...rest] = me.user.name.split(" ");
  const form = useAppForm({
    defaultValues: {
      firstName: first,
      lastName: rest.join(" "),
      image: me.user.image,
      productUpdates: me.user.productUpdates,
    },
    validators: { onSubmit: profileSchema },
    onSubmit: async ({ value, formApi }) => {
      setFormError(null);
      try {
        await api("/api/v1/me/profile", { method: "PATCH", body: value });
        await refetchMe(queryClient);
        formApi.reset(value);
        toast.success("Profile saved");
      } catch (e) {
        setFormError(
          applyServerError(formApi.setFieldMeta, ["firstName", "lastName"] as const, e) || null,
        );
      }
    },
  });
  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        void form.handleSubmit();
      }}
    >
      <form.AppForm>
        <FieldGroup className="gap-5">
          <form.Subscribe selector={(s) => `${s.values.firstName} ${s.values.lastName}`}>
            {(fullName) => (
              <form.Field name="image">
                {(field) => (
                  <ImagePicker
                    label="Upload photo"
                    hint="PNG, JPG, WebP or GIF, up to 5 MB"
                    value={field.state.value}
                    onChange={(url) => field.handleChange(url)}
                    fallback={
                      initials(fullName) || <UserRound className="size-6 text-muted-foreground" />
                    }
                  />
                )}
              </form.Field>
            )}
          </form.Subscribe>
          <div className="grid gap-4 sm:grid-cols-2">
            <form.AppField name="firstName">
              {(f) => <f.TextField label="First name" autoComplete="given-name" />}
            </form.AppField>
            <form.AppField name="lastName">
              {(f) => <f.TextField label="Last name" autoComplete="family-name" />}
            </form.AppField>
          </div>
          <form.AppField name="productUpdates">
            {(f) => (
              <f.SwitchField
                label="Product updates"
                description="Occasional emails about new features."
              />
            )}
          </form.AppField>
          <FormAlert message={formError} />
          <form.Subscribe selector={(s) => s.isDirty}>
            {(dirty) => (
              <form.SubmitButton className="self-start" disabled={!dirty}>
                Save profile
              </form.SubmitButton>
            )}
          </form.Subscribe>
        </FieldGroup>
      </form.AppForm>
    </form>
  );
}

/** The availability line under the username; null until there's a result, so the hint shows. */
function availabilityStatus(
  pending: boolean,
  result: { username: string; available: boolean } | undefined,
): ReactNode {
  if (pending)
    return (
      <FieldDescription className="flex items-center gap-1.5">
        <Spinner className="size-3" /> Checking availability…
      </FieldDescription>
    );
  if (result?.available)
    return (
      <FieldDescription className="flex items-center gap-1.5 text-success">
        <CircleCheck className="size-3.5" aria-hidden="true" /> {result.username} is available
      </FieldDescription>
    );
  if (result)
    return (
      <FieldDescription className="flex items-center gap-1.5 text-destructive">
        <CircleX className="size-3.5" aria-hidden="true" /> That username is taken
      </FieldDescription>
    );
  return null;
}

function UsernameForm() {
  const me = useMe();
  const queryClient = useQueryClient();
  const [formError, setFormError] = useState<string | null>(null);
  const form = useAppForm({
    defaultValues: { username: me.user.username ?? "" },
    onSubmit: async ({ value, formApi }) => {
      setFormError(null);
      try {
        const saved = await saveUsername(value.username);
        await refetchMe(queryClient);
        formApi.reset({ username: saved.username });
        toast.success("Username saved");
      } catch (e) {
        setFormError(applyServerError(formApi.setFieldMeta, ["username"] as const, e) || null);
      }
    },
  });
  const value = useStore(form.store, (s) => s.values.username.trim().toLowerCase());
  const [debounced] = useDebouncedValue(value, { wait: 300 });
  const valid = usernameSchema.safeParse(debounced).success;
  const unchanged = debounced === me.user.username;
  const check = useQuery({ ...usernameCheckQuery(debounced), enabled: valid && !unchanged });
  const pending = value !== debounced || check.isFetching;
  const status = !value || unchanged || !valid ? null : availabilityStatus(pending, check.data);
  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        void form.handleSubmit();
      }}
    >
      <form.AppForm>
        <FieldGroup className="gap-4">
          <form.AppField
            name="username"
            validators={{
              onSubmit: ({ value: v }) => usernameSchema.safeParse(v).error?.issues[0]?.message,
            }}
          >
            {(f) => (
              <f.TextField
                label="Username"
                prefix="@"
                autoComplete="username"
                spellCheck={false}
                status={status}
                description="Lowercase letters, numbers, dots, dashes and underscores."
              />
            )}
          </form.AppField>
          <FormAlert message={formError} />
          <form.SubmitButton
            className="self-start"
            disabled={unchanged || (Boolean(check.data) && !check.data?.available)}
          >
            Save username
          </form.SubmitButton>
        </FieldGroup>
      </form.AppForm>
    </form>
  );
}

function LeaveWorkspace() {
  const workspace = useCurrentWorkspace();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function leave() {
    setBusy(true);
    setError(null);
    try {
      await leaveWorkspace(workspace.id);
      await refetchMe(queryClient);
      // The app root picks another workspace you belong to, or onboarding.
      window.location.assign("/");
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Couldn't leave the workspace");
      setBusy(false);
    }
  }
  return (
    <SettingsSection
      title="Leave workspace"
      description={`You'll lose access to ${workspace.name}. An admin can let you back in later.`}
    >
      <Dialog open={open} onOpenChange={setOpen}>
        <Button variant="destructive" size="sm" onClick={() => setOpen(true)}>
          Leave {workspace.name}
        </Button>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Leave {workspace.name}?</DialogTitle>
            <DialogDescription>
              Your issues, comments and history stay. To come back, ask an admin of this workspace
              to unsuspend you.
            </DialogDescription>
          </DialogHeader>
          <FormAlert message={error} />
          <DialogFooter>
            <DialogClose asChild>
              <Button variant="outline">Cancel</Button>
            </DialogClose>
            <Button variant="destructive" disabled={busy} onClick={() => void leave()}>
              {busy && <Spinner />} Leave workspace
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </SettingsSection>
  );
}

export function ProfilePage() {
  return (
    <SettingsFrame title="Profile" description="How teammates see you across every workspace.">
      <SettingsSection title="Your details">
        <ProfileForm />
      </SettingsSection>
      <SettingsSection title="Username">
        <UsernameForm />
      </SettingsSection>
      <SettingsSection title="Email" description="Used to sign in to every workspace.">
        <ChangeEmail />
      </SettingsSection>
      <LeaveWorkspace />
    </SettingsFrame>
  );
}
