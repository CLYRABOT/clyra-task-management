import { LogoMark } from "@clyra/ui/components/logo";
import { cn } from "@clyra/ui/lib/utils";

/**
 * The Clyra mark, dimmed and slowly breathing, as the loading indicator. Dimmed with opacity only:
 * the artwork itself must not be recoloured or filtered (see apps/web/CLAUDE.md). People who ask
 * for reduced motion get a still mark.
 */
function LoadingMark({ className }: { className?: string }) {
  return (
    <div role="status" aria-label="Loading" className="flex items-center justify-center">
      <LogoMark className={cn("size-10 opacity-60 motion-safe:animate-pulse", className)} />
    </div>
  );
}

/** Full-page loading, for when there is no app frame yet (the router's root pending state). */
export function LoadingScreen() {
  return (
    <div className="flex min-h-dvh items-center justify-center bg-background">
      <LoadingMark />
    </div>
  );
}

/**
 * Loading inside the app frame: the empty sidebar column and the inset page panel, with the mark
 * in the middle, so the frame doesn't jump when the workspace finishes loading.
 */
export function AppLoadingScreen() {
  return (
    <div className="flex h-dvh overflow-hidden bg-sidebar">
      <div aria-hidden="true" className="hidden w-60 shrink-0 md:block" />
      <div
        className={cn(
          "flex min-w-0 flex-1 items-center justify-center bg-background md:my-2 md:mr-2 md:rounded-xl md:border md:shadow-xs",
          "classic:md:m-0 classic:md:rounded-none classic:md:border-y-0 classic:md:border-r-0 classic:md:shadow-none",
        )}
      >
        <LoadingMark />
      </div>
    </div>
  );
}
