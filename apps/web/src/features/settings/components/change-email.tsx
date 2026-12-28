import { Button } from "@clyra/ui/components/button";
import { Field, FieldDescription, FieldLabel } from "@clyra/ui/components/field";
import { Input } from "@clyra/ui/components/input";
import { useQuery } from "@tanstack/react-query";
import { MailCheck, Pencil } from "lucide-react";
import { useState } from "react";
import { z } from "zod";
import { FormAlert } from "#/shared/form/index.ts";
import { authClient } from "#/shared/lib/auth-client.ts";
import { configQuery } from "#/shared/lib/queries.ts";
import { useMe } from "#/shared/lib/use-me.ts";
import { useCurrentWorkspace } from "#/shared/lib/use-workspace.ts";

const emailSchema = z.email("Enter a valid email");

/**
 * The sign-in email, for every workspace. Changing it takes two clicks: one from the current
 * address, then one from the new address (P4).
 */
export function ChangeEmail() {
  const me = useMe();
  const workspace = useCurrentWorkspace();
  // Both confirmations arrive by email, so without account emails the address can't change.
  const accountEmails = useQuery(configQuery).data?.accountEmails ?? true;
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [sentFor, setSentFor] = useState<string | null>(null);

  async function submit() {
    const newEmail = value.trim().toLowerCase();
    if (!emailSchema.safeParse(newEmail).success) return setError("Enter a valid email");
    if (newEmail === me.user.email) return setError("That's already your email");
    setError(null);
    setBusy(true);
    const res = await authClient.changeEmail({
      newEmail,
      callbackURL: `/${workspace.urlKey}/settings/profile`,
    });
    setBusy(false);
    if (res.error) return setError(res.error.message ?? "Couldn't start the change. Try again.");
    setSentFor(newEmail);
    setEditing(false);
    setValue("");
  }

  return (
    <div className="flex flex-col gap-3">
      <Field>
        <FieldLabel htmlFor="account-email">Email</FieldLabel>
        <div className="flex gap-2">
          <Input id="account-email" value={me.user.email} readOnly disabled />
          {!editing && accountEmails && (
            <Button
              variant="outline"
              aria-label="Change email"
              onClick={() => {
                setEditing(true);
                setSentFor(null);
              }}
            >
              <Pencil />
              Change
            </Button>
          )}
        </div>
      </Field>
      {editing && (
        <form
          noValidate
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <Field>
            <FieldLabel htmlFor="account-new-email">New email</FieldLabel>
            <Input
              id="account-new-email"
              type="email"
              autoComplete="email"
              autoFocus
              value={value}
              onChange={(e) => setValue(e.target.value)}
            />
            <FieldDescription>
              {me.user.emailVerified
                ? "We'll email your current address to approve the change, then the new address to confirm it. Nothing changes until both are confirmed."
                : "We'll email the new address to confirm it. Nothing changes until it's confirmed."}
            </FieldDescription>
          </Field>
          <FormAlert message={error} />
          <div className="flex gap-2">
            <Button type="submit" disabled={busy}>
              Send confirmation
            </Button>
            <Button type="button" variant="ghost" onClick={() => setEditing(false)}>
              Cancel
            </Button>
          </div>
        </form>
      )}
      {sentFor && (
        <div
          role="status"
          className="flex items-start gap-3 rounded-lg border bg-subtle p-4 text-[13px]"
        >
          <MailCheck className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden="true" />
          {me.user.emailVerified ? (
            <p>
              Check <span className="font-medium">{me.user.email}</span> to approve the change to{" "}
              <span className="font-medium">{sentFor}</span>. The links expire in 24 hours.
            </p>
          ) : (
            // Better Auth skips the approval step for an address that was never verified.
            <p>
              Check <span className="font-medium">{sentFor}</span> to confirm the change. The link
              expires in 24 hours.
            </p>
          )}
        </div>
      )}
    </div>
  );
}
