import { Spinner } from "@clyra/ui/components/spinner";
import { useEffect, useRef, useState } from "react";
import { FormAlert } from "#/shared/form/index.ts";
import { EmailCodeForm, useCodeSignIn } from "./email-code-form.tsx";

/**
 * Uses the code from the link once. If it fails (expired, used, or opened on a device without
 * the link's search params), the user can type a fresh code instead.
 */
export function LoginCode(props: {
  email?: string | undefined;
  code?: string | undefined;
  redirect?: string | undefined;
}) {
  const signIn = useCodeSignIn(props.redirect);
  const [error, setError] = useState<string | null>(null);
  const started = useRef(false);
  const { email, code } = props;
  const valid = Boolean(email && code && /^\d{6}$/.test(code));

  useEffect(() => {
    if (!valid || started.current) return;
    started.current = true;
    void signIn(email ?? "", code ?? "").then(setError);
  }, [valid, email, code, signIn]);

  if (!valid) return <FormAlert message="This sign-in link is incomplete. Request a new code." />;
  if (error)
    return (
      <div className="flex flex-col gap-4">
        <FormAlert message={error} />
        <EmailCodeForm email={email ?? ""} redirect={props.redirect} />
      </div>
    );
  return (
    <div className="flex justify-center py-6">
      <Spinner />
    </div>
  );
}
