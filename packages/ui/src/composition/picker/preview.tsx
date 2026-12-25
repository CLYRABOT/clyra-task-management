import { useCommandState } from "cmdk";
import { HoverCard as HoverCardPrimitive } from "radix-ui";
import { type ReactElement, type ReactNode, useContext, useEffect, useState } from "react";
import { cn } from "../../lib/utils.ts";
import { PickerContext } from "./context.ts";

/** How long a row stays active before its card opens. */
export const PREVIEW_DELAY_MS = 450;

/**
 * A card beside a row, shown once the row has been active for a moment. cmdk makes the hovered
 * row active, so this follows both the mouse and the arrow keys, and closes when the row isn't
 * active any more. It works in any cmdk list: inside a Picker, Escape on the card closes the
 * picker; elsewhere pass `onEscape` to close whatever holds the list.
 */
export function RowPreview({
  value,
  preview,
  children,
  className,
  onEscape,
}: {
  value: string;
  preview: ReactNode;
  children: ReactElement;
  className?: string;
  onEscape?: () => void;
}) {
  const picker = useContext(PickerContext);
  const active = useCommandState((s) => s.value === value);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!active) {
      setOpen(false);
      return;
    }
    const t = setTimeout(() => setOpen(true), PREVIEW_DELAY_MS);
    return () => clearTimeout(t);
  }, [active]);

  return (
    <HoverCardPrimitive.Root open={open} onOpenChange={(o) => !o && setOpen(false)}>
      <HoverCardPrimitive.Trigger asChild>{children}</HoverCardPrimitive.Trigger>
      <HoverCardPrimitive.Portal>
        <HoverCardPrimitive.Content
          data-slot="picker-preview"
          side="right"
          align="start"
          sideOffset={10}
          collisionPadding={8}
          // The card is a layer of its own, so Escape would only close it; close the picker too.
          onEscapeKeyDown={() => (onEscape ? onEscape() : picker?.setOpen(false))}
          className={cn(
            "z-50 w-72 rounded-lg border bg-popover p-3 text-popover-foreground shadow-lg outline-hidden data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:animate-in data-[state=open]:fade-in-0",
            className,
          )}
        >
          {preview}
        </HoverCardPrimitive.Content>
      </HoverCardPrimitive.Portal>
    </HoverCardPrimitive.Root>
  );
}
