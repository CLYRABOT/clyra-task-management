import { createFileRoute } from "@tanstack/react-router";
import { ResetPasswordPage } from "#/features/auth/index.ts";

export const Route = createFileRoute("/reset-password")({
  ssr: false,
  validateSearch: (s: Record<string, unknown>) => ({
    token: typeof s.token === "string" ? s.token : undefined,
    error: typeof s.error === "string" ? s.error : undefined,
  }),
  head: () => ({ meta: [{ title: "Choose a new password · Clyra" }] }),
  component: function ResetPassword() {
    const { token, error } = Route.useSearch();
    return <ResetPasswordPage token={token} error={error} />;
  },
});
