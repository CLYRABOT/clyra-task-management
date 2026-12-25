import { Command as CommandPrimitive } from "cmdk";
import { Popover as PopoverPrimitive } from "radix-ui";
import { type ComponentProps, type KeyboardEvent, type ReactNode, useContext, useRef } from "react";
import { cn } from "../../lib/utils.ts";
import { PickerSubLevelContext, usePicker } from "./context.ts";
import { type Shortcut, ShortcutHint } from "./shortcut.tsx";

/**
 * Matches the search against a row's words (its label and keywords), never its value: values are
 * ids, and "1" must not match the row whose id happens to be "1". Prefix matches rank first.
 */
export function pickerFilter(_value: string, search: string, keywords?: string[]): number {
  const q = search.trim().toLowerCase();
  if (!q) return 1;
  const words = (keywords ?? []).join(" ").toLowerCase();
  if (words.startsWith(q)) return 1;
  if (words.split(/\s+/).some((w) => w.startsWith(q))) return 0.8;
  return words.includes(q) ? 0.5 : 0;
}

export type PickerContentProps = Omit<
  ComponentProps<typeof PopoverPrimitive.Content>,
  "children" | "asChild"
> & {
  children: ReactNode;
  /** Accessible name of the list, e.g. "Priority". */
  label?: string;
};

/** The popover: a cmdk list that filters, navigates with the arrows and picks with Enter. */
export function PickerContent({
  children,
  label,
  className,
  align = "start",
  sideOffset = 6,
  collisionPadding = 8,
  onOpenAutoFocus,
  ...props
}: PickerContentProps) {
  const picker = usePicker("PickerContent");
  const subLevel = useContext(PickerSubLevelContext);
  const root = useRef<HTMLDivElement>(null);

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    // A submenu sits inside its parent's React tree (through the portal): keep its keys from
    // also moving or picking in the parent list.
    if (subLevel) e.stopPropagation();
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const input = root.current?.querySelector<HTMLInputElement>("[cmdk-input]");
    const caretAtEnd = !input || input.selectionStart === input.value.length;
    if (e.key === "ArrowRight" && caretAtEnd) {
      const active = root.current?.querySelector("[cmdk-item][data-selected=true]");
      const value = active?.getAttribute("data-value");
      if (value && picker.openSub(value)) e.preventDefault();
      return;
    }
    if (e.key === "ArrowLeft" && subLevel && !picker.query) {
      e.preventDefault();
      subLevel.back();
      return;
    }
    // Digits pick numbered rows while nothing is typed; once searching they are text.
    if (picker.query || !/^[0-9]$/.test(e.key)) return;
    if (picker.runShortcut(e.key)) e.preventDefault();
  };

  return (
    <PopoverPrimitive.Portal>
      <PopoverPrimitive.Content
        data-slot="picker-content"
        align={align}
        sideOffset={sideOffset}
        // Keep clear of the window edge (pickers often open from the right-hand sidebar).
        collisionPadding={collisionPadding}
        onOpenAutoFocus={(e) => {
          onOpenAutoFocus?.(e);
          if (e.defaultPrevented) return;
          // Focus the search box, or the list itself when there is none, so arrows work at once.
          e.preventDefault();
          const input = root.current?.querySelector<HTMLInputElement>("[cmdk-input]");
          (input ?? root.current)?.focus();
        }}
        className={cn(
          "z-50 w-64 origin-(--radix-popover-content-transform-origin) overflow-hidden rounded-lg border bg-popover text-popover-foreground shadow-lg outline-hidden",
          "data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-95",
          className,
        )}
        {...props}
      >
        <CommandPrimitive
          ref={root}
          tabIndex={-1}
          label={label}
          filter={pickerFilter}
          onKeyDown={onKeyDown}
          className="flex flex-col outline-hidden"
        >
          {children}
        </CommandPrimitive>
      </PopoverPrimitive.Content>
    </PopoverPrimitive.Portal>
  );
}

export type PickerSearchProps = {
  /** e.g. "Set priority to…". The box is named by PickerContent's `label` (cmdk links them). */
  placeholder: string;
  /** The key that opens this picker, shown at the right of the box. */
  shortcut?: Shortcut;
  className?: string;
};

export function PickerSearch({ placeholder, shortcut, className }: PickerSearchProps) {
  const picker = usePicker("PickerSearch");
  return (
    <div
      data-slot="picker-search"
      className={cn("flex h-10 items-center gap-2 border-b px-3", className)}
    >
      <CommandPrimitive.Input
        value={picker.query}
        onValueChange={picker.setQuery}
        placeholder={placeholder}
        className="h-full min-w-0 flex-1 bg-transparent text-[13px] outline-hidden placeholder:text-muted-foreground"
      />
      {shortcut && <ShortcutHint shortcut={shortcut} />}
    </div>
  );
}

export function PickerList({ className, ...props }: ComponentProps<typeof CommandPrimitive.List>) {
  return (
    <CommandPrimitive.List
      data-slot="picker-list"
      className={cn("max-h-80 scroll-py-1 overflow-x-hidden overflow-y-auto p-1", className)}
      {...props}
    />
  );
}

/** Shown when nothing matches the search, unless a create row offers to make it. */
export function PickerEmpty({
  className,
  ...props
}: ComponentProps<typeof CommandPrimitive.Empty>) {
  const picker = usePicker("PickerEmpty");
  if (picker.createShown) return null;
  return (
    <CommandPrimitive.Empty
      data-slot="picker-empty"
      className={cn("px-3 py-3 text-[13px] text-muted-foreground", className)}
      {...props}
    />
  );
}

export type PickerGroupProps = Omit<ComponentProps<typeof CommandPrimitive.Group>, "heading"> & {
  heading?: ReactNode;
};

export function PickerGroup({ className, ...props }: PickerGroupProps) {
  return (
    <CommandPrimitive.Group
      data-slot="picker-group"
      className={cn(
        "[&:not(:first-child)]:mt-1 [&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:pt-1.5 [&_[cmdk-group-heading]]:pb-1 [&_[cmdk-group-heading]]:text-xs [&_[cmdk-group-heading]]:font-medium [&_[cmdk-group-heading]]:text-muted-foreground",
        className,
      )}
      {...props}
    />
  );
}

export function PickerSeparator({
  className,
  ...props
}: ComponentProps<typeof CommandPrimitive.Separator>) {
  return (
    <CommandPrimitive.Separator
      data-slot="picker-separator"
      className={cn("-mx-1 my-1 h-px bg-border", className)}
      {...props}
    />
  );
}
