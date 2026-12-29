import { useEffect, useState } from "react";

/**
 * The current time in ms, re-rendering every `intervalMs`: for text and lists that depend on the
 * time ("in 2 hours", snoozed items coming back).
 */
export function useNow(intervalMs = 60_000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(t);
  }, [intervalMs]);
  return now;
}
