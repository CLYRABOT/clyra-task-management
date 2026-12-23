import { Logo } from "@clyra/ui/components/logo";
import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { type ReactNode, useEffect } from "react";
import { authClient } from "#/shared/lib/auth-client.ts";
import { useMe } from "#/shared/lib/use-me.ts";
import { setDraft } from "../store.ts";
import { AppPreview } from "./app-preview.tsx";

/** Outer chrome for all onboarding steps: logo, card with form + live preview, footer. */
export function OnboardingLayout({ children }: { children: ReactNode }) {
  const me = useMe();
  const queryClient = useQueryClient();
  const navigate = useNavigate();

  // Seed the preview from what the server already knows (e.g. after a reload mid-onboarding).
  useEffect(() => {
    const ws = me.workspaces[0];
    const [first = "", ...rest] = me.onboarding.step === "profile" ? [] : me.user.name.split(" ");
    setDraft({
      email: me.user.email,
      image: me.user.image,
      firstName: first,
      lastName: rest.join(" "),
      workspaceName: ws?.name ?? "",
      urlKey: ws?.urlKey ?? "",
      logoUrl: ws?.logoUrl ?? null,
    });
  }, [me]);

  async function signOut() {
    await authClient.signOut();
    queryClient.clear();
    await navigate({ to: "/login" });
  }

  return (
    <div className="flex min-h-dvh flex-col bg-subtle">
      <header className="flex justify-center pt-8 pb-7">
        <Logo orientation="stacked" />
      </header>
      <main className="flex flex-1 items-start justify-center px-4 lg:items-center">
        <div className="grid w-full max-w-[1120px] overflow-hidden rounded-2xl border bg-background shadow-sm lg:min-h-[660px] lg:grid-cols-[minmax(0,1fr)_minmax(0,1.05fr)]">
          <section className="flex flex-col px-6 py-8 sm:px-12 sm:py-12">{children}</section>
          <aside
            aria-hidden="true"
            className="relative hidden overflow-hidden border-l bg-subtle lg:block"
          >
            <AppPreview />
          </aside>
        </div>
      </main>
      <footer className="flex flex-wrap items-center justify-center gap-x-2 gap-y-1 py-6 text-xs text-muted-foreground">
        <span>© {new Date().getFullYear()} Clyra</span>
        <span aria-hidden="true">·</span>
        <a href="/legal/privacy" className="hover:text-foreground">
          Privacy Policy
        </a>
        <span aria-hidden="true">·</span>
        <a href="mailto:support@clyra.dev" className="hover:text-foreground">
          Support
        </a>
        <span aria-hidden="true">·</span>
        <button type="button" onClick={signOut} className="hover:text-foreground">
          Sign out
        </button>
      </footer>
    </div>
  );
}
