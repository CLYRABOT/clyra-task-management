import { useEffect } from "react";
import { api } from "#/shared/lib/api.ts";
import { useMe } from "#/shared/lib/use-me.ts";

/**
 * Tell the server which time zone this browser is in, so teammates see your local time. Only
 * sent when it differs from what the server has (first sign-in, travel, a changed setting).
 */
export function useReportTimeZone() {
  const me = useMe();
  useEffect(() => {
    const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (!timeZone || timeZone === me.user.timeZone) return;
    void api("/api/v1/me/time-zone", { method: "PUT", body: { timeZone } }).catch(() => {});
  }, [me.user.timeZone]);
}
