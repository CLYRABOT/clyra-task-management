import type { FavoriteTarget } from "@clyra/domain";
import { type ComponentType, createContext, useContext } from "react";

/**
 * The favorites star, provided by the app shell. Pages in any feature render
 * `<FavoriteButton target>`; a context keeps them from importing the favorites feature, which
 * itself reads their data (that import would be a cycle).
 */
const FavoriteSlot = createContext<ComponentType<{ target: FavoriteTarget }> | null>(null);

export const FavoriteSlotProvider = FavoriteSlot.Provider;

export function FavoriteButton({ target }: { target: FavoriteTarget }) {
  const Star = useContext(FavoriteSlot);
  return Star ? <Star target={target} /> : null;
}
