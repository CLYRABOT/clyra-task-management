import { Button } from "@clyra/ui/components/button";
import { Toaster } from "@clyra/ui/components/sonner";
import { Spinner } from "@clyra/ui/components/spinner";
import { TooltipProvider } from "@clyra/ui/components/tooltip";
import { QueryClientProvider } from "@tanstack/react-query";
import {
  createRootRouteWithContext,
  type ErrorComponentProps,
  HeadContent,
  Outlet,
  Scripts,
} from "@tanstack/react-router";
import { type ReactNode, useEffect } from "react";
import type { Me } from "#/shared/lib/queries.ts";
import {
  startTheme,
  syncThemeFromServer,
  THEME_BOOT_SCRIPT,
  useIsDark,
} from "#/shared/lib/theme.ts";
import type { RouterContext } from "../router.tsx";
import appCss from "../styles.css?url";

export const Route = createRootRouteWithContext<RouterContext>()({
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1" },
      { name: "theme-color", content: "#ffffff" },
      { title: "Clyra" },
    ],
    links: [
      { rel: "stylesheet", href: appCss },
      { rel: "icon", href: "/brand/clyra-logo.svg", type: "image/svg+xml" },
      { rel: "apple-touch-icon", href: "/brand/clyra-logo-180.png" },
    ],
  }),
  component: RootComponent,
  pendingComponent: PendingScreen,
  errorComponent: ErrorScreen,
  notFoundComponent: NotFoundScreen,
});

function RootComponent() {
  const { queryClient } = Route.useRouteContext();
  const dark = useIsDark();
  useEffect(() => {
    startTheme();
    const current = queryClient.getQueryData<Me | null>(["me"]);
    if (current) syncThemeFromServer(current.user.preferences);
    // Whenever /me arrives (sign-in, refetch, another device's change), adopt its appearance.
    return queryClient.getQueryCache().subscribe((event) => {
      if (event.type !== "updated" || event.query.queryKey[0] !== "me") return;
      const me = event.query.state.data as Me | null | undefined;
      if (me) syncThemeFromServer(me.user.preferences);
    });
  }, [queryClient]);
  return (
    <RootDocument>
      <QueryClientProvider client={queryClient}>
        <TooltipProvider delayDuration={300}>
          <Outlet />
          <Toaster theme={dark ? "dark" : "light"} position="bottom-right" />
        </TooltipProvider>
      </QueryClientProvider>
    </RootDocument>
  );
}

function RootDocument({ children }: Readonly<{ children: ReactNode }>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        {/* biome-ignore lint/security/noDangerouslySetInnerHtml: static theme boot script, no user input */}
        <script dangerouslySetInnerHTML={{ __html: THEME_BOOT_SCRIPT }} />
        <HeadContent />
      </head>
      <body>
        {children}
        <Scripts />
      </body>
    </html>
  );
}

function PendingScreen() {
  return (
    <div className="flex min-h-dvh items-center justify-center text-muted-foreground">
      <Spinner className="size-5" />
    </div>
  );
}

function ErrorScreen({ error, reset }: ErrorComponentProps) {
  return (
    <div className="flex min-h-dvh flex-col items-center justify-center gap-3 p-6 text-center">
      <h1 className="text-lg font-semibold">Something went wrong</h1>
      <p className="max-w-md text-sm text-muted-foreground">
        {error instanceof Error ? error.message : "Unexpected error"}
      </p>
      <Button variant="outline" onClick={reset}>
        Try again
      </Button>
    </div>
  );
}

function NotFoundScreen() {
  return (
    <div className="flex min-h-dvh flex-col items-center justify-center gap-2 p-6 text-center">
      <h1 className="text-lg font-semibold">Page not found</h1>
      <a href="/" className="text-sm text-primary hover:underline">
        Go home
      </a>
    </div>
  );
}
