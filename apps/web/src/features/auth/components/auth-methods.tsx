import { Button } from "@clyra/ui/components/button";
import { useQuery } from "@tanstack/react-query";
import { Mail } from "lucide-react";
import { useState } from "react";
import { configQuery } from "#/shared/lib/queries.ts";
import { BackToMethods, CredentialsForm } from "./credentials-form.tsx";
import { GoogleButton } from "./google-button.tsx";
import { PasskeyButton } from "./passkey-button.tsx";

/**
 * Method picker (Google / email). Choosing email reveals the email form in place.
 * Invite links arrive with the email prefilled, so they skip straight to the form.
 */
export function AuthMethods(props: {
  mode: "signin" | "signup";
  redirect?: string | undefined;
  initialEmail?: string | undefined;
}) {
  const config = useQuery(configQuery);
  const [method, setMethod] = useState<"choose" | "email">(props.initialEmail ? "email" : "choose");
  const google = Boolean(config.data?.googleAuth);

  if (method === "email") {
    return (
      <div className="animate-in fade-in slide-in-from-bottom-1 duration-300">
        <CredentialsForm {...props} />
        <BackToMethods onClick={() => setMethod("choose")} />
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      <GoogleButton callbackURL={props.redirect ?? "/"} primary />
      <Button
        type="button"
        size="lg"
        variant={google ? "outline" : "default"}
        className="w-full"
        onClick={() => setMethod("email")}
      >
        <Mail />
        Continue with email
      </Button>
      {props.mode === "signin" && <PasskeyButton redirect={props.redirect} />}
    </div>
  );
}
