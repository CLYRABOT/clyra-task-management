import { createFileRoute } from "@tanstack/react-router";
import { redirectIfSignedIn, SignupPage } from "#/features/auth/index.ts";
import { authSearch } from "#/shared/lib/redirect.ts";

export const Route = createFileRoute("/signup")({
  ssr: false,
  validateSearch: authSearch,
  head: () => ({ meta: [{ title: "Create account · Clyra" }] }),
  beforeLoad: ({ context, search }) => redirectIfSignedIn(context.queryClient, search.redirect),
  component: function Signup() {
    return <SignupPage search={Route.useSearch()} />;
  },
});
