import { Popover as PopoverPrimitive } from "radix-ui";
import {
  type ReactElement,
  type ReactNode,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
} from "react";
import { PickerContent } from "./content.tsx";
import {
  PickerContext,
  PickerSubLevelContext,
  PickerSubTriggerContext,
  usePicker,
} from "./context.ts";
import { Picker, type PickerMultipleProps, type PickerSingleProps } from "./picker.tsx";

type NestedPickerProps =
  | Omit<PickerSingleProps, "open" | "defaultOpen" | "onOpenChange" | "children">
  | Omit<PickerMultipleProps, "open" | "defaultOpen" | "onOpenChange" | "children">;

export type PickerSubProps = NestedPickerProps & {
  /** The row in the parent list, usually a PickerItem. It gets the ▸ and keeps its own pick. */
  trigger: ReactElement;
  /** The submenu's parts: PickerSearch, PickerList… */
  children: ReactNode;
  /** Accessible name of the submenu's list. */
  label?: string;
  contentClassName?: string;
  onOpenChange?: (open: boolean) => void;
};

/** Focus the parent list again: its search box, or the list itself. */
function focusList(from: Element | null) {
  const root = from?.closest<HTMLElement>("[cmdk-root]");
  (root?.querySelector<HTMLInputElement>("[cmdk-input]") ?? root)?.focus();
}

/**
 * A nested picker beside one row ("Nuro ▸" → "Change lead team…"). It has its own value. It opens
 * with the row's ▸ or ArrowRight; ArrowLeft (with an empty search) or Escape goes back.
 */
export function PickerSub({
  trigger,
  children,
  label,
  contentClassName,
  onOpenChange,
  ...picker
}: PickerSubProps) {
  // The row belongs to the parent picker: give it the parent's context back inside ours.
  const parent = usePicker("PickerSub");
  const [open, setOpenState] = useState(false);
  const anchor = useRef<HTMLDivElement>(null);

  const setOpen = useCallback(
    (next: boolean) => {
      setOpenState(next);
      onOpenChange?.(next);
    },
    [onOpenChange],
  );
  const triggerCtx = useMemo(() => ({ open, setOpen }), [open, setOpen]);
  const level = useMemo(
    () => ({
      back: () => {
        setOpenState(false);
        onOpenChange?.(false);
        focusList(anchor.current);
      },
    }),
    [onOpenChange],
  );

  return (
    <Picker {...(picker as PickerSingleProps)} open={open} onOpenChange={setOpen}>
      <PopoverPrimitive.Anchor asChild>
        <div ref={anchor} data-slot="picker-sub-anchor">
          <PickerContext.Provider value={parent}>
            <PickerSubTriggerContext.Provider value={triggerCtx}>
              {trigger}
            </PickerSubTriggerContext.Provider>
          </PickerContext.Provider>
        </div>
      </PopoverPrimitive.Anchor>
      <PickerSubLevelContext.Provider value={level}>
        <PickerContent
          label={label}
          side="right"
          align="start"
          sideOffset={8}
          alignOffset={-5}
          className={contentClassName}
          onCloseAutoFocus={(e) => {
            e.preventDefault();
            focusList(anchor.current);
          }}
        >
          {children}
        </PickerContent>
      </PickerSubLevelContext.Provider>
    </Picker>
  );
}

/** For a row: its submenu, when it has one. */
export const usePickerSubTrigger = () => useContext(PickerSubTriggerContext);
