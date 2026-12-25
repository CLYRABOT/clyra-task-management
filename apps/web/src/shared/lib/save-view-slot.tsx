import type { ViewFilterGroup, ViewKind } from "@clyra/domain";
import { type ComponentType, createContext, useContext } from "react";

/** What a list hands the "Save view" button: what it shows now, as a view would store it. */
export type SaveViewProps = {
  kind: ViewKind;
  filter: ViewFilterGroup;
  display: Record<string, unknown>;
  /** Offer this team as the view's scope (a team page). */
  teamId?: string | null;
  /** Shown only once there's something worth saving (a filter, or a page that is one). */
  enabled: boolean;
};

/**
 * The "Save view" button, provided by the app shell. Lists in any feature render
 * `<SaveViewButton …>`; the context keeps them from importing the views feature, which reads
 * their data (that import would be a cycle), as with the favorites star.
 */
const SaveViewSlot = createContext<ComponentType<SaveViewProps> | null>(null);

export const SaveViewSlotProvider = SaveViewSlot.Provider;

export function SaveViewButton(props: SaveViewProps) {
  const Button = useContext(SaveViewSlot);
  return Button ? <Button {...props} /> : null;
}
