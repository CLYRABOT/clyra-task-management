/** A group in the advanced builder: all/any of its rows, which can be conditions or groups. */
import { Button } from "@clyra/ui/components/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@clyra/ui/components/select";
import { cn } from "@clyra/ui/lib/utils";
import { ListPlus, Plus, X } from "lucide-react";
import type { InitiativeLookups } from "../../../data/use-initiative-list.ts";
import type { Condition, FilterGroup, FilterNode } from "../../../model/filters.ts";
import { ConditionEditor } from "./condition-editor.tsx";

/** Groups nest this deep at most (the top one is 1), which keeps the builder readable. */
const MAX_DEPTH = 3;

const NEW_CONDITION: Condition = { kind: "set", field: "status", op: "is", values: [] };

export function GroupEditor({
  group,
  onChange,
  onRemove,
  depth = 1,
  lookups,
}: {
  group: FilterGroup;
  onChange: (next: FilterGroup) => void;
  /** Absent for the top group, which can't be removed. */
  onRemove?: () => void;
  depth?: number;
  lookups: InitiativeLookups;
}) {
  const setChild = (i: number, next: FilterNode | null) => {
    const children = [...group.children];
    if (next) children[i] = next;
    else children.splice(i, 1);
    onChange({ ...group, children });
  };
  const add = (node: FilterNode) => onChange({ ...group, children: [...group.children, node] });

  return (
    <fieldset
      className={cn("flex flex-col gap-2", depth > 1 && "rounded-lg border bg-subtle/60 p-2.5")}
    >
      <legend className="sr-only">{depth === 1 ? "Filter" : "Group"}</legend>
      <div className="flex items-center gap-2 text-[12px] text-muted-foreground">
        <span>Match</span>
        <Select
          value={group.combinator}
          onValueChange={(v) => onChange({ ...group, combinator: v as "and" | "or" })}
        >
          <SelectTrigger aria-label="Match" className="h-7 w-24 px-2 text-[12px]">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="and" className="text-[13px]">
              all
            </SelectItem>
            <SelectItem value="or" className="text-[13px]">
              any
            </SelectItem>
          </SelectContent>
        </Select>
        <span>of the following</span>
        {onRemove && (
          <Button
            variant="ghost"
            size="icon"
            className="ml-auto size-7"
            aria-label="Remove group"
            onClick={onRemove}
          >
            <X className="size-3.5" aria-hidden="true" />
          </Button>
        )}
      </div>

      {group.children.map((child, i) =>
        child.kind === "group" ? (
          <GroupEditor
            // Rows have no ids; their position is their identity while editing.
            // biome-ignore lint/suspicious/noArrayIndexKey: see above
            key={i}
            group={child}
            depth={depth + 1}
            lookups={lookups}
            onChange={(next) => setChild(i, next)}
            onRemove={() => setChild(i, null)}
          />
        ) : (
          <ConditionEditor
            // biome-ignore lint/suspicious/noArrayIndexKey: see above
            key={i}
            condition={child}
            lookups={lookups}
            onChange={(next) => setChild(i, next)}
            onRemove={() => setChild(i, null)}
          />
        ),
      )}

      <div className="flex gap-1">
        <Button
          variant="ghost"
          size="sm"
          className="h-7 gap-1.5 px-2 text-[12px]"
          onClick={() => add(NEW_CONDITION)}
        >
          <Plus className="size-3.5" aria-hidden="true" />
          Add condition
        </Button>
        {depth < MAX_DEPTH && (
          <Button
            variant="ghost"
            size="sm"
            className="h-7 gap-1.5 px-2 text-[12px]"
            onClick={() =>
              add({
                kind: "group",
                combinator: group.combinator === "and" ? "or" : "and",
                children: [NEW_CONDITION],
              })
            }
          >
            <ListPlus className="size-3.5" aria-hidden="true" />
            Add group
          </Button>
        )}
      </div>
    </fieldset>
  );
}
