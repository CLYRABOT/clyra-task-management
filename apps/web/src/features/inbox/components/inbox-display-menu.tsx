/** Inbox display options: Priority tab, snoozed and unread ordering, and which row icons show. */
import { Button } from "@clyra/ui/components/button";
import { Popover, PopoverContent, PopoverTrigger } from "@clyra/ui/components/popover";
import { Switch } from "@clyra/ui/components/switch";
import { cn } from "@clyra/ui/lib/utils";
import { SlidersHorizontal } from "lucide-react";
import { useId } from "react";
import { type InboxView, setInboxView, useInboxView } from "../store.ts";

function Toggle({ label, field }: { label: string; field: keyof InboxView }) {
  const id = useId();
  const view = useInboxView();
  return (
    <div className="flex items-center justify-between gap-3 py-1">
      <label htmlFor={id} className="text-[13px]">
        {label}
      </label>
      <Switch
        id={id}
        size="sm"
        checked={Boolean(view[field])}
        onCheckedChange={(c) => setInboxView({ [field]: c })}
      />
    </div>
  );
}

function Property({ label, field }: { label: string; field: "showStatus" | "showPriority" }) {
  const view = useInboxView();
  const on = view[field];
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={() => setInboxView({ [field]: !on })}
      className={cn(
        "rounded-md border px-2 py-0.5 text-[12px] transition-colors",
        on ? "bg-accent text-foreground" : "text-muted-foreground hover:text-foreground",
      )}
    >
      {label}
    </button>
  );
}

export function InboxDisplayMenu() {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          size="icon-sm"
          className="size-7 text-muted-foreground"
          aria-label="Display options"
          title="Display options"
        >
          <SlidersHorizontal className="size-4" aria-hidden="true" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-64 p-3">
        <Toggle label="Priority inbox" field="tabs" />
        <Toggle label="Show snoozed" field="showSnoozed" />
        <Toggle label="Show unread first" field="unreadFirst" />
        <div className="mt-2 border-t pt-2">
          <p className="mb-1.5 text-[12px] text-muted-foreground">Display properties</p>
          <div className="flex flex-wrap gap-1.5">
            <Property label="Status" field="showStatus" />
            <Property label="Priority" field="showPriority" />
          </div>
        </div>
      </PopoverContent>
    </Popover>
  );
}
