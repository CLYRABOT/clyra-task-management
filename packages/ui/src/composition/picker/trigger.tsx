import { cva, type VariantProps } from "class-variance-authority";
import { Popover as PopoverPrimitive, Slot, Tooltip as TooltipPrimitive } from "radix-ui";
import { type ComponentProps, type ReactNode, useState } from "react";
import { cn } from "../../lib/utils.ts";
import { usePicker } from "./context.ts";
import { type Shortcut, ShortcutHint } from "./shortcut.tsx";

export const pickerTriggerVariants = cva(
  "inline-flex shrink-0 items-center gap-1.5 text-[13px] font-medium whitespace-nowrap outline-hidden transition-colors select-none focus-visible:ring-2 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-3.5",
  {
    variants: {
      variant: {
        /** A rounded chip, as in property rows and the create dialog. */
        pill: "h-7 rounded-full border border-border/60 bg-secondary/60 px-2.5 hover:bg-accent data-[state=open]:bg-accent",
        /** No chrome until hovered, for dense rows and table cells. */
        ghost: "h-7 rounded-md px-1.5 hover:bg-accent data-[state=open]:bg-accent",
      },
      placeholder: {
        true: "text-muted-foreground",
        false: "text-foreground",
      },
    },
    defaultVariants: { variant: "pill", placeholder: false },
  },
);

export type PickerTriggerProps = Omit<ComponentProps<"button">, "children"> &
  VariantProps<typeof pickerTriggerVariants> & {
    children: ReactNode;
    /** Shown on hover, e.g. "Set priority". */
    tooltip?: ReactNode;
    /** The key that opens the picker, shown in the tooltip. */
    shortcut?: Shortcut;
    /** Render the caller's element instead of a button (it must forward ref and props). */
    asChild?: boolean;
  };

/**
 * Opens the picker. Muted while nothing is chosen (`placeholder`). The tooltip names the action
 * and its shortcut, and stays away while the picker is open.
 */
export function PickerTrigger({
  children,
  tooltip,
  shortcut,
  asChild,
  variant,
  placeholder,
  className,
  ...props
}: PickerTriggerProps) {
  const picker = usePicker("PickerTrigger");
  const [hover, setHover] = useState(false);
  const Comp = asChild ? Slot.Root : "button";

  // Only set what has a value: Slot lets the child's props win, so an explicit `undefined` would
  // wipe what Radix puts on the trigger (type="button"; without it a pill in a form submits it).
  const own: Record<string, unknown> = { "data-slot": "picker-trigger" };
  if (placeholder) own["data-placeholder"] = true;
  if (!asChild) own.type = "button";
  // aria-keyshortcuts lists alternatives, not sequences, so only a single key goes there.
  if (typeof shortcut === "string") own["aria-keyshortcuts"] = shortcut;
  const classes = asChild
    ? className
    : cn(pickerTriggerVariants({ variant, placeholder }), className);
  if (classes) own.className = classes;

  const button = (
    <PopoverPrimitive.Trigger asChild>
      <Comp {...own} {...props}>
        {children}
      </Comp>
    </PopoverPrimitive.Trigger>
  );

  if (!tooltip) return button;
  return (
    <TooltipPrimitive.Provider delayDuration={400}>
      <TooltipPrimitive.Root open={hover && !picker.open} onOpenChange={setHover}>
        <TooltipPrimitive.Trigger asChild>{button}</TooltipPrimitive.Trigger>
        <TooltipPrimitive.Portal>
          <TooltipPrimitive.Content
            data-slot="picker-tooltip"
            side="bottom"
            align="start"
            sideOffset={6}
            className="z-50 flex items-center gap-2 rounded-md border bg-popover px-2 py-1 text-xs font-medium text-popover-foreground shadow-md data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=delayed-open]:animate-in data-[state=delayed-open]:fade-in-0"
          >
            {tooltip}
            {shortcut && <ShortcutHint shortcut={shortcut} />}
          </TooltipPrimitive.Content>
        </TooltipPrimitive.Portal>
      </TooltipPrimitive.Root>
    </TooltipPrimitive.Provider>
  );
}
