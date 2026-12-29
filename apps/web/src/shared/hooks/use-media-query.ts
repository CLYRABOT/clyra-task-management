import { useCallback, useSyncExternalStore } from "react";

/**
 * Whether a CSS media query matches now, updating when it changes. `fallback` is the answer while
 * prerendering, where there is no window: pick the layout that looks least wrong for a moment.
 */
export function useMediaQuery(query: string, fallback = true): boolean {
  const subscribe = useCallback(
    (onChange: () => void) => {
      const mq = window.matchMedia(query);
      mq.addEventListener("change", onChange);
      return () => mq.removeEventListener("change", onChange);
    },
    [query],
  );
  return useSyncExternalStore(
    subscribe,
    () => window.matchMedia(query).matches,
    () => fallback,
  );
}

/** Whether a media query matches right now, outside React (event handlers). False without a window. */
export const mediaMatches = (query: string): boolean =>
  typeof window !== "undefined" && window.matchMedia(query).matches;
