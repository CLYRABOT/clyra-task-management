/** The filter menu's Title & summary page: the search box text becomes a contains filter. */
import { CommandGroup, CommandItem } from "@clyra/ui/components/command";
import { addCondition } from "../../../model/filters.ts";
import { updateFilter } from "../../../store/view-store.ts";

export function TextFilterPage({
  workspaceId,
  query,
  onDone,
}: {
  workspaceId: string;
  query: string;
  onDone: () => void;
}) {
  const value = query.trim();
  if (!value)
    return (
      <p className="px-3 py-4 text-center text-[13px] text-muted-foreground">
        Type to search initiative names and summaries
      </p>
    );
  const add = (op: "contains" | "notContains") => {
    updateFilter(workspaceId, (f) => addCondition(f, { kind: "text", op, value }));
    onDone();
  };
  return (
    <CommandGroup>
      <CommandItem value="contains" onSelect={() => add("contains")} className="text-[13px]">
        Contains “{value}”
      </CommandItem>
      <CommandItem value="notContains" onSelect={() => add("notContains")} className="text-[13px]">
        Doesn’t contain “{value}”
      </CommandItem>
    </CommandGroup>
  );
}
