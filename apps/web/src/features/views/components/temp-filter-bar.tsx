/**
 * Temporary filters on a saved view, as chips, with Reset and (for editors) Save, which folds
 * them into the view for everyone.
 */
import type { ViewFilterGroup } from "@clyra/domain";
import { Button } from "@clyra/ui/components/button";
import { X } from "lucide-react";

export function TempFilterBar({
  temp,
  displayChanged = false,
  describe,
  onRemove,
  onReset,
  onSave,
}: {
  temp: ViewFilterGroup;
  /** Display options differ from the saved ones. */
  displayChanged?: boolean;
  describe: (index: number) => string;
  onRemove: (index: number) => void;
  onReset: () => void;
  /** Absent for people who can't edit the view. */
  onSave?: () => void;
}) {
  if (!temp.children.length && !displayChanged) return null;
  return (
    <section
      aria-label="Unsaved changes"
      className="flex shrink-0 flex-wrap items-center gap-1.5 border-b px-3 py-2 md:px-6"
    >
      {temp.children.map((_, i) => (
        <span
          // biome-ignore lint/suspicious/noArrayIndexKey: conditions have no id; order is stable.
          key={i}
          className="inline-flex h-6 items-center gap-1 rounded-full border bg-subtle pr-1 pl-2.5 text-[12px]"
        >
          {describe(i)}
          <button
            type="button"
            aria-label={`Remove filter: ${describe(i)}`}
            className="rounded-full p-0.5 text-muted-foreground hover:bg-accent hover:text-foreground"
            onClick={() => onRemove(i)}
          >
            <X className="size-3" aria-hidden="true" />
          </button>
        </span>
      ))}
      {displayChanged && (
        <span className="text-[12px] text-muted-foreground">Display options changed</span>
      )}
      <span className="flex-1" />
      <Button size="xs" variant="ghost" className="h-6" onClick={onReset}>
        Reset
      </Button>
      {onSave && (
        <Button size="xs" className="h-6" onClick={onSave}>
          Save
        </Button>
      )}
    </section>
  );
}
