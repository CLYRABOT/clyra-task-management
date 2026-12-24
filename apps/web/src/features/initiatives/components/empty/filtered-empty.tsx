/**
 * Nothing to show in this tab: either the filters hide everything ("N hidden by filters" with
 * a way out), or the tab is simply empty.
 */
import { Button } from "@clyra/ui/components/button";
import { ListFilter, X } from "lucide-react";
import { plural } from "../toolbar/filter-menu/field-options.tsx";

export function FilteredEmpty({
  hidden,
  tabLabel,
  onClear,
}: {
  hidden: number;
  tabLabel: string;
  onClear: () => void;
}) {
  if (hidden === 0)
    return (
      <p className="px-6 py-16 text-center text-[13px] text-muted-foreground">
        No {tabLabel.toLowerCase()} initiatives
      </p>
    );
  return (
    <div className="flex flex-col items-center gap-5 px-6 py-16 text-center">
      <div className="flex size-14 rotate-[-8deg] items-center justify-center rounded-2xl border border-dashed">
        <ListFilter className="size-6 text-muted-foreground" aria-hidden="true" />
      </div>
      <p className="text-[15px] font-medium text-muted-foreground">
        No initiatives matching the filters
      </p>
      <div className="flex items-center gap-6 rounded-lg border bg-subtle py-2 pr-2 pl-4 text-[13px]">
        <span>
          <span className="font-medium">{plural(hidden, "initiative")}</span>{" "}
          <span className="text-muted-foreground">hidden by filters</span>
        </span>
        <Button variant="ghost" size="sm" className="h-7 gap-1.5 px-2" onClick={onClear}>
          Clear filters
          <X className="size-3.5" aria-hidden="true" />
        </Button>
      </div>
    </div>
  );
}
