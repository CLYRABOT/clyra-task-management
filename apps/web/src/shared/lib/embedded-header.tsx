import { createContext, type ReactNode, useContext } from "react";

/**
 * For a page shown inside another one (an issue in the inbox's right pane): its header drops the
 * app's menu and sidebar buttons, which the outer page already has, and takes the host's controls
 * instead, so the pane has one header row, not two.
 */
export type EmbeddedHeader = {
  /** Before the title (the inbox's "back" on narrow screens). */
  leading?: ReactNode;
  /** After the page's own actions (the inbox's snooze, read and delete). */
  trailing?: ReactNode;
};

const EmbeddedHeaderContext = createContext<EmbeddedHeader | null>(null);

export const EmbeddedHeaderProvider = EmbeddedHeaderContext.Provider;

export function useEmbeddedHeader(): EmbeddedHeader | null {
  return useContext(EmbeddedHeaderContext);
}
