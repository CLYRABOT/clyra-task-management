import { createContext, useContext } from "react";

export type PickerContextValue = {
  multiple: boolean;
  open: boolean;
  setOpen: (open: boolean) => void;
  /** The search text; empty when there is no search box. */
  query: string;
  setQuery: (query: string) => void;
  isSelected: (value: string) => boolean;
  /** Pick a value: replaces it (single) or toggles it (multiple). */
  select: (value: string) => void;
  /** Close after a pick unless the row or the root says otherwise. */
  closeOnSelect: boolean;
  /** Rows with a number shortcut register here, so a digit can pick them. */
  registerShortcut: (key: string, run: () => void) => () => void;
  runShortcut: (key: string) => boolean;
  /** Rows register their text, so a create row knows when the search names an existing one. */
  registerRowText: (text: string) => () => void;
  hasRowText: (text: string) => boolean;
  /** A create row is showing: the empty state steps aside for it. */
  createShown: boolean;
  setCreateShown: (shown: boolean) => void;
  /** Rows with a submenu register its opener, so ArrowRight on the active row opens it. */
  registerSub: (value: string, open: () => void) => () => void;
  openSub: (value: string) => boolean;
};

/** Set inside a PickerSub: lets its content go back to the parent list. */
export const PickerSubLevelContext = createContext<{ back: () => void } | null>(null);

/** Set around a row that owns a submenu. */
export const PickerSubTriggerContext = createContext<{
  open: boolean;
  setOpen: (open: boolean) => void;
} | null>(null);

export const PickerContext = createContext<PickerContextValue | null>(null);

export function usePicker(part: string): PickerContextValue {
  const ctx = useContext(PickerContext);
  if (!ctx) throw new Error(`<${part}> must be used inside <Picker>`);
  return ctx;
}
