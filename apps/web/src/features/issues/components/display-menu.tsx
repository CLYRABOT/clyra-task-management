/** Display options popover for issue lists and boards, laid out like Linear's. */
import { Button } from "@clyra/ui/components/button";
import { Popover, PopoverContent, PopoverTrigger } from "@clyra/ui/components/popover";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@clyra/ui/components/select";
import { Switch } from "@clyra/ui/components/switch";
import { ToggleGroup, ToggleGroupItem } from "@clyra/ui/components/toggle-group";
import { cn } from "@clyra/ui/lib/utils";
import {
  ArrowDownNarrowWide,
  ArrowDownUp,
  ArrowUpNarrowWide,
  Columns3,
  Rows3,
  SlidersHorizontal,
} from "lucide-react";
import { type ReactNode, useId } from "react";
import {
  COMPLETED_WINDOWS,
  type CompletedWindow,
  DEFAULT_DISPLAY,
  DISPLAY_PROPERTIES,
  GROUPINGS,
  type Grouping,
  ORDERINGS,
  type Ordering,
} from "../lib/display.ts";
import type { IssueLayout } from "../lib/view.ts";
import { useDisplay, useSetDisplay } from "../ui-store.ts";
import { ToolbarIconButton } from "./toolbar.tsx";

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-h-7 items-center justify-between gap-3 text-[13px] text-muted-foreground">
      <span>{label}</span>
      <div className="flex items-center gap-1.5">{children}</div>
    </div>
  );
}

function SwitchRow({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (v: boolean) => void;
}) {
  const id = useId();
  return (
    <div className="flex min-h-7 items-center justify-between gap-3 text-[13px] text-muted-foreground">
      <label htmlFor={id}>{label}</label>
      <Switch id={id} checked={checked} onCheckedChange={onChange} size="sm" />
    </div>
  );
}

function Choice<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: { value: T; label: string }[];
  onChange: (v: T) => void;
}) {
  return (
    <Select value={value} onValueChange={(v) => onChange(v as T)}>
      <SelectTrigger
        aria-label={label}
        size="sm"
        className="h-7 w-36 border-transparent data-[size=sm]:h-7 bg-muted/60 px-2 text-[12px] font-medium text-foreground shadow-none hover:bg-muted"
      >
        <SelectValue />
      </SelectTrigger>
      <SelectContent align="end">
        {options.map((o) => (
          <SelectItem key={o.value} value={o.value} className="text-[13px]">
            {o.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

function DirectionButton({
  label,
  pressed,
  onClick,
  children,
}: {
  label: string;
  pressed: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <Button
      variant="ghost"
      size="icon-xs"
      aria-label={label}
      aria-pressed={pressed}
      title={label}
      onClick={onClick}
      className={cn("text-muted-foreground", pressed && "bg-accent text-foreground")}
    >
      {children}
    </Button>
  );
}

/**
 * `layout`/`onLayoutChange` add the List/Board switch; `grouping` turns the grouping rows off
 * where a page groups on its own.
 */
export function DisplayMenu({
  layout,
  onLayoutChange,
  grouping = true,
}: {
  layout?: IssueLayout;
  onLayoutChange?: (layout: IssueLayout) => void;
  grouping?: boolean;
}) {
  const d = useDisplay();
  const setDisplay = useSetDisplay();
  const isList = layout !== "board";
  // Hidden columns and layout aside, anything off the defaults marks the button, as in Linear.
  const { hiddenColumns: _h, ...rest } = d;
  const { hiddenColumns: _dh, ...defaults } = DEFAULT_DISPLAY;
  const changed = JSON.stringify(rest) !== JSON.stringify(defaults);
  const sortedUp = d.orderReversed;
  return (
    <Popover>
      <PopoverTrigger asChild>
        <ToolbarIconButton label={changed ? "Display options (changed)" : "Display options"}>
          <SlidersHorizontal aria-hidden="true" />
          {changed && (
            <span
              aria-hidden="true"
              className="absolute -top-px -right-px size-2 rounded-full bg-primary ring-2 ring-background"
            />
          )}
        </ToolbarIconButton>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-[340px] p-0">
        {layout && onLayoutChange && (
          <ToggleGroup
            type="single"
            value={layout}
            onValueChange={(v) => v && onLayoutChange(v as IssueLayout)}
            aria-label="Layout"
            className="grid w-full grid-cols-2 gap-1.5 p-3 pb-1"
          >
            {(
              [
                { value: "list", label: "List", icon: Rows3 },
                { value: "board", label: "Board", icon: Columns3 },
              ] as const
            ).map((o) => (
              <ToggleGroupItem
                key={o.value}
                value={o.value}
                className="h-8 gap-2 rounded-lg! border border-transparent bg-muted/50 text-[13px] font-medium text-muted-foreground hover:text-foreground data-[state=on]:border-border data-[state=on]:bg-accent data-[state=on]:text-foreground data-[state=on]:shadow-xs"
              >
                <o.icon className="size-3.5" aria-hidden="true" />
                {o.label}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        )}
        <div className="flex flex-col gap-1.5 p-3">
          {grouping && (
            <>
              <Row label="Grouping">
                <DirectionButton
                  label="Reverse group order"
                  pressed={d.groupsReversed}
                  onClick={() => setDisplay({ groupsReversed: !d.groupsReversed })}
                >
                  <ArrowDownUp aria-hidden="true" />
                </DirectionButton>
                <Choice<Grouping>
                  label="Grouping"
                  value={d.grouping}
                  options={GROUPINGS}
                  onChange={(grouping) =>
                    setDisplay({
                      grouping,
                      // A sub-group equal to the group says nothing; drop it.
                      subGrouping: grouping === d.subGrouping ? "none" : d.subGrouping,
                    })
                  }
                />
              </Row>
              <Row label="Sub-grouping">
                <Choice<Grouping>
                  label="Sub-grouping"
                  value={d.subGrouping}
                  options={GROUPINGS.filter((g) => g.value === "none" || g.value !== d.grouping)}
                  onChange={(subGrouping) => setDisplay({ subGrouping })}
                />
              </Row>
            </>
          )}
          <Row label="Ordering">
            <DirectionButton
              label={sortedUp ? "Sort descending" : "Sort ascending"}
              pressed={sortedUp}
              onClick={() => setDisplay({ orderReversed: !d.orderReversed })}
            >
              {sortedUp ? (
                <ArrowUpNarrowWide aria-hidden="true" />
              ) : (
                <ArrowDownNarrowWide aria-hidden="true" />
              )}
            </DirectionButton>
            <Choice<Ordering>
              label="Ordering"
              value={d.ordering}
              options={ORDERINGS}
              onChange={(ordering) => setDisplay({ ordering })}
            />
          </Row>
          <SwitchRow
            label="Order completed by recency"
            checked={d.completedByRecency}
            onChange={(completedByRecency) => setDisplay({ completedByRecency })}
          />
        </div>
        <div className="flex flex-col gap-1.5 border-t p-3">
          <Row label="Completed issues">
            <Choice<CompletedWindow>
              label="Completed issues"
              value={d.completed}
              options={COMPLETED_WINDOWS}
              onChange={(completed) => setDisplay({ completed })}
            />
          </Row>
          <SwitchRow
            label="Show sub-issues"
            checked={d.showSubIssues}
            onChange={(showSubIssues) => setDisplay({ showSubIssues })}
          />
        </div>
        <div className="flex flex-col gap-1.5 border-t p-3">
          {grouping && (
            <>
              <p className="text-[12px] font-medium text-foreground">
                {isList ? "List options" : "Board options"}
              </p>
              <SwitchRow
                label="Show empty groups"
                checked={d.showEmptyGroups}
                onChange={(showEmptyGroups) => setDisplay({ showEmptyGroups })}
              />
            </>
          )}
          <p id="issue-display-properties" className="mt-1 text-[13px] text-muted-foreground">
            Display properties
          </p>
          <ul aria-labelledby="issue-display-properties" className="flex flex-wrap gap-1.5">
            {DISPLAY_PROPERTIES.map((p) => {
              const on = d.properties.includes(p.value);
              return (
                <li key={p.value}>
                  <button
                    type="button"
                    aria-pressed={on}
                    onClick={() =>
                      setDisplay({
                        properties: on
                          ? d.properties.filter((x) => x !== p.value)
                          : [...d.properties, p.value],
                      })
                    }
                    className={cn(
                      "h-6 rounded-full border px-2.5 text-[12px] transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring/50",
                      on
                        ? "border-transparent bg-accent font-medium text-foreground"
                        : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    {p.label}
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
        {changed && (
          <div className="flex justify-end border-t px-3 py-2">
            <Button
              variant="ghost"
              size="xs"
              className="text-[12px] text-muted-foreground"
              onClick={() => setDisplay({ ...DEFAULT_DISPLAY, hiddenColumns: d.hiddenColumns })}
            >
              Reset to default
            </Button>
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}
