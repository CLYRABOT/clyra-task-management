import { LogoMark } from "@clyra/ui/components/logo";
import type { ReactNode } from "react";
import { Showcase } from "./showcase.tsx";

/** Split-screen frame for sign-in and sign-up: form on the left, product tour on the right. */
export function AuthLayout({
  title,
  description,
  children,
  footer,
}: {
  title: string;
  description: string;
  children: ReactNode;
  footer?: ReactNode;
}) {
  return (
    <div className="grid min-h-dvh bg-background p-3 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)]">
      <main className="flex flex-col px-6 py-8 sm:px-12">
        <div className="flex flex-1 items-center justify-center">
          <div className="w-full max-w-[360px]">
            <LogoMark className="size-12 drop-shadow-md" />
            <h1 className="mt-6 text-2xl font-semibold tracking-tight">{title}</h1>
            <p className="mt-2 text-sm text-muted-foreground">{description}</p>
            <div className="mt-8">{children}</div>
          </div>
        </div>
        {footer && (
          <div className="mx-auto w-full max-w-[360px] pt-8 text-xs text-muted-foreground">
            {footer}
          </div>
        )}
      </main>
      <aside className="hidden lg:block">
        <Showcase />
      </aside>
    </div>
  );
}

export function TermsNote() {
  return (
    <p className="text-balance">
      By continuing you agree to the{" "}
      <a href="/legal/terms" className="underline underline-offset-2 hover:text-foreground">
        Terms of Service
      </a>{" "}
      and{" "}
      <a href="/legal/privacy" className="underline underline-offset-2 hover:text-foreground">
        Privacy Policy
      </a>
      .
    </p>
  );
}
