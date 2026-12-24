/** Display options: grouping, ordering, and which properties the rows show. */
import { Button } from "@clyra/ui/components/button";
import { Popover, PopoverContent, PopoverTrigger } from "@clyra/ui/components/popover";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@clyra/ui/components/select";
import { cn } from "@clyra/ui/lib/utils";
import { SlidersHorizontal } from "lucide-react";
import {
  DISPLAY_PROPERTIES,
  GROUPINGS,
  type Grouping,
  ORDERINGS,
  type Ordering,
} from "../../model/view-config.ts";
import {
  type InitiativesView,
  setInitiativesView,
  toggleProperty,
} from "../../store/view-store.ts";

export function DisplayMenu({ workspaceId, view }: { workspaceId: string; view: InitiativesView }) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          variant="outline"
          size="icon"
          className="size-7 rounded-full text-muted-foreground"
          aria-label="Display options"
        >
          <SlidersHorizontal className="size-3.5" aria-hidden="true" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80 p-0">
        <div className="flex flex-col gap-2 p-3">
          <Row label="Grouping">
            <Select
              value={view.grouping}
              onValueChange={(v) => setInitiativesView(workspaceId, { grouping: v as Grouping })}
            >
              <SelectTrigger aria-label="Grouping" className="h-7 w-40 px-2 text-[12px]">
                <SelectValue />
              </SelectTrigger>
              <SelectContent align="end">
                {GROUPINGS.map((g) => (
                  <SelectItem key={g.id} value={g.id} className="text-[13px]">
                    {g.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Row>
          <Row label="Ordering">
            <Select
              value={view.ordering}
              onValueChange={(v) => setInitiativesView(workspaceId, { ordering: v as Ordering })}
            >
              <SelectTrigger aria-label="Ordering" className="h-7 w-40 px-2 text-[12px]">
                <SelectValue />
              </SelectTrigger>
              <SelectContent align="end">
                {ORDERINGS.map((o) => (
                  <SelectItem key={o.id} value={o.id} className="text-[13px]">
                    {o.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Row>
        </div>
        <div className="border-t p-3">
          <p id="display-properties" className="mb-2 text-[12px] text-muted-foreground">
            Display properties
          </p>
          <ul aria-labelledby="display-properties" className="flex flex-wrap gap-1.5">
            {DISPLAY_PROPERTIES.map((p) => {
              const on = view.properties.includes(p.id);
              return (
                <li key={p.id}>
                  <button
                    type="button"
                    aria-pressed={on}
                    onClick={() => toggleProperty(workspaceId, p.id)}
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
      </PopoverContent>
    </Popover>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3 text-[13px] text-muted-foreground">
      {label}
      {children}
    </div>
  );
}
