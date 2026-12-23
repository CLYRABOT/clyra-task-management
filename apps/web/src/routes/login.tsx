import { createFileRoute } from "@tanstack/react-router";
import { LoginPage, redirectIfSignedIn } from "#/features/auth/index.ts";
import { authSearch } from "#/shared/lib/redirect.ts";

export const Route = createFileRoute("/login")({
  ssr: false,
  validateSearch: authSearch,
  head: () => ({ meta: [{ title: "Sign in · Clyra" }] }),
  beforeLoad: ({ context, search }) => redirectIfSignedIn(context.queryClient, search.redirect),
  component: function Login() {
    return <LoginPage search={Route.useSearch()} />;
  },
});
