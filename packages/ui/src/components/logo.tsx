import type * as React from "react";
import { cn } from "../lib/utils.ts";

/**
 * Official Clyra app icon (public/brand/clyra-logo.svg): the branding/ glyph in brushed metal on a dark tile.
 * Use the file as-is; change the artwork in that one file, not with CSS filters.
 */
const LOGO_SRC = "/brand/clyra-logo.svg";

/** App icon. The tile and its rounding are part of the artwork. */
function LogoMark({ className, ...props }: Omit<React.ComponentProps<"img">, "src">) {
  return (
    <img
      src={LOGO_SRC}
      alt=""
      aria-hidden="true"
      draggable={false}
      className={cn("size-8 select-none", className)}
      {...props}
    />
  );
}

/** Mark + wordmark. `stacked` puts the wordmark under the mark (centered page headers). */
function Logo({
  className,
  orientation = "horizontal",
  ...props
}: React.ComponentProps<"div"> & { orientation?: "horizontal" | "stacked" }) {
  const stacked = orientation === "stacked";
  return (
    <div
      data-orientation={orientation}
      className={cn("flex items-center", stacked ? "flex-col gap-2.5" : "gap-2", className)}
      {...props}
    >
      <LogoMark className={stacked ? "size-12 drop-shadow-md" : "size-7"} />
      <span className={cn("font-semibold tracking-tight", stacked ? "text-lg" : "text-[15px]")}>
        Clyra
      </span>
    </div>
  );
}

export { Logo, LogoMark };
