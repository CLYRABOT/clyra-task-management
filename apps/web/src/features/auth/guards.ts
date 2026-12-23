import type { QueryClient } from "@tanstack/react-query";
import { redirect } from "@tanstack/react-router";
import { type Me, meQuery, stepPath } from "#/shared/lib/queries.ts";

/** beforeLoad helper: signed-out users go to /login (and come back afterwards). */
export async function requireSession(queryClient: QueryClient, returnTo?: string): Promise<Me> {
  const me = await queryClient.fetchQuery(meQuery);
  if (!me) throw redirect({ to: "/login", search: returnTo ? { redirect: returnTo } : {} });
  return me;
}

/** beforeLoad helper for /login and /signup: signed-in users skip ahead. */
export async function redirectIfSignedIn(queryClient: QueryClient, to?: string): Promise<void> {
  const me = await queryClient.fetchQuery(meQuery);
  if (me) throw redirect({ href: to ?? stepPath(me) });
}
