import { Kbd } from "../../components/kbd.tsx";
import { cn } from "../../lib/utils.ts";

/** One key ("P") or a sequence (["P", "T"], shown as "P then T"). */
export type Shortcut = string | readonly string[];

export const shortcutKeys = (s: Shortcut): readonly string[] => (typeof s === "string" ? [s] : s);

/** Accessible text for a shortcut, e.g. "P then T". */
export const shortcutLabel = (s: Shortcut) => shortcutKeys(s).join(" then ");

export function ShortcutHint({ shortcut, className }: { shortcut: Shortcut; className?: string }) {
  const keys = shortcutKeys(shortcut);
  return (
    <span
      data-slot="picker-shortcut"
      className={cn(
        "inline-flex shrink-0 items-center gap-1 text-xs text-muted-foreground",
        className,
      )}
    >
      {keys.map((k, i) => (
        // Keys in a sequence can repeat ("G then G"), so the position is part of the key.
        // biome-ignore lint/suspicious/noArrayIndexKey: static, never reordered
        <span key={i} className="inline-flex items-center gap-1">
          {i > 0 && <span>then</span>}
          <Kbd className="h-5 min-w-5 rounded border border-border/60 bg-transparent px-1 text-[11px]">
            {k}
          </Kbd>
        </span>
      ))}
    </span>
  );
}
