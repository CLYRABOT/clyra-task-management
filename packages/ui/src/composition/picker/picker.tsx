import { Popover as PopoverPrimitive } from "radix-ui";
import { type ReactNode, useCallback, useMemo, useRef, useState } from "react";
import { PickerContext, type PickerContextValue } from "./context.ts";

type Common = {
  children: ReactNode;
  open?: boolean;
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** Close after a pick. Defaults to true for single choice, false for multiple. */
  closeOnSelect?: boolean;
};

export type PickerSingleProps = Common & {
  multiple?: false;
  value?: string | null;
  defaultValue?: string | null;
  /** Called with the picked value, also when it is already the current one. */
  onValueChange?: (value: string) => void;
};

export type PickerMultipleProps = Common & {
  multiple: true;
  value?: string[];
  defaultValue?: string[];
  /** Called with the whole new selection after a row is toggled. */
  onValueChange?: (value: string[]) => void;
};

export type PickerProps = PickerSingleProps | PickerMultipleProps;

/** Controlled when `value` is given, otherwise keeps its own state. */
function useControllable<T>(value: T | undefined, initial: T) {
  const [own, setOwn] = useState(initial);
  return [value === undefined ? own : value, setOwn] as const;
}

/**
 * The root of a picker: a popover holding a searchable list. It owns the selection, the open
 * state and the search text; the parts read them from context.
 */
export function Picker(props: PickerProps) {
  const { children, onOpenChange } = props;
  const multiple = props.multiple === true;

  const [open, setOwnOpen] = useControllable(props.open, props.defaultOpen ?? false);
  const [query, setQuery] = useState("");
  const [single, setSingle] = useControllable<string | null>(
    props.multiple ? undefined : props.value,
    props.multiple ? null : (props.defaultValue ?? null),
  );
  const [many, setMany] = useControllable<string[]>(
    props.multiple ? props.value : undefined,
    props.multiple ? (props.defaultValue ?? []) : [],
  );

  const setOpen = useCallback(
    (next: boolean) => {
      setOwnOpen(next);
      // A reopened picker starts with an empty search.
      if (!next) setQuery("");
      onOpenChange?.(next);
    },
    [setOwnOpen, onOpenChange],
  );

  // The latest props, so `select` stays stable while callers pass new handlers each render.
  const latest = useRef(props);
  latest.current = props;

  const select = useCallback(
    (v: string) => {
      const p = latest.current;
      if (p.multiple) {
        const next = many.includes(v) ? many.filter((x) => x !== v) : [...many, v];
        setMany(next);
        p.onValueChange?.(next);
      } else {
        setSingle(v);
        p.onValueChange?.(v);
      }
    },
    [many, setMany, setSingle],
  );

  const shortcuts = useRef(new Map<string, () => void>());
  const registerShortcut = useCallback((key: string, run: () => void) => {
    shortcuts.current.set(key, run);
    return () => {
      if (shortcuts.current.get(key) === run) shortcuts.current.delete(key);
    };
  }, []);
  const runShortcut = useCallback((key: string) => {
    const run = shortcuts.current.get(key);
    run?.();
    return Boolean(run);
  }, []);

  const rowTexts = useRef(new Map<string, number>());
  const registerRowText = useCallback((text: string) => {
    const key = text.trim().toLowerCase();
    rowTexts.current.set(key, (rowTexts.current.get(key) ?? 0) + 1);
    return () => {
      const n = (rowTexts.current.get(key) ?? 1) - 1;
      if (n > 0) rowTexts.current.set(key, n);
      else rowTexts.current.delete(key);
    };
  }, []);
  const hasRowText = useCallback(
    (text: string) => rowTexts.current.has(text.trim().toLowerCase()),
    [],
  );
  const [createShown, setCreateShown] = useState(false);

  const subs = useRef(new Map<string, () => void>());
  const registerSub = useCallback((value: string, open: () => void) => {
    subs.current.set(value, open);
    return () => {
      if (subs.current.get(value) === open) subs.current.delete(value);
    };
  }, []);
  const openSub = useCallback((value: string) => {
    const open = subs.current.get(value);
    open?.();
    return Boolean(open);
  }, []);

  const ctx = useMemo<PickerContextValue>(
    () => ({
      multiple,
      open,
      setOpen,
      query,
      setQuery,
      isSelected: (v) => (multiple ? many.includes(v) : single === v),
      select,
      closeOnSelect: props.closeOnSelect ?? !multiple,
      registerShortcut,
      runShortcut,
      registerRowText,
      hasRowText,
      createShown,
      setCreateShown,
      registerSub,
      openSub,
    }),
    [
      registerSub,
      openSub,
      registerRowText,
      hasRowText,
      createShown,
      multiple,
      open,
      setOpen,
      query,
      many,
      single,
      select,
      props.closeOnSelect,
      registerShortcut,
      runShortcut,
    ],
  );

  return (
    <PickerContext.Provider value={ctx}>
      <PopoverPrimitive.Root open={open} onOpenChange={setOpen}>
        {children}
      </PopoverPrimitive.Root>
    </PickerContext.Provider>
  );
}
