import { createContext, type ReactNode, useContext } from "react";

/**
 * Content the app shell puts at the right end of every page header (live users, sync state).
 * A context keeps `shared/` free of feature imports: the workspace feature provides it.
 */
const HeaderSlot = createContext<ReactNode>(null);

export const HeaderSlotProvider = HeaderSlot.Provider;

export function useHeaderSlot(): ReactNode {
  return useContext(HeaderSlot);
}
