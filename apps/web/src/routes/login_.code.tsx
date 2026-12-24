import { createFileRoute } from "@tanstack/react-router";
import { LoginCodePage } from "#/features/auth/index.ts";
import { safeRedirect } from "#/shared/lib/redirect.ts";

export const Route = createFileRoute("/login_/code")({
  ssr: false,
  validateSearch: (s: Record<string, unknown>) => ({
    email: typeof s.email === "string" && s.email.includes("@") ? s.email : undefined,
    // The router JSON-parses search values, so "280762" arrives as a number.
    code: typeof s.code === "string" || typeof s.code === "number" ? String(s.code) : undefined,
    redirect: safeRedirect(s.redirect),
  }),
  head: () => ({ meta: [{ title: "Signing in · Clyra" }] }),
  component: function LoginCodeRoute() {
    const search = Route.useSearch();
    return <LoginCodePage email={search.email} code={search.code} redirect={search.redirect} />;
  },
});
