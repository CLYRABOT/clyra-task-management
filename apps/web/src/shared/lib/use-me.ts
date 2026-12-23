import { useSuspenseQuery } from "@tanstack/react-query";
import { type Me, meQuery } from "#/shared/lib/queries.ts";

/** The signed-in user. Only for routes guarded by requireSession. */
export function useMe(): Me {
  const { data } = useSuspenseQuery(meQuery);
  if (!data) throw new Error("useMe() used outside a signed-in route");
  return data;
}
