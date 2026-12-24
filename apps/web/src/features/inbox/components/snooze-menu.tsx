/**
 * Snooze picker: presets, a custom date and time, and "Unsnooze" for a snoozed row. H opens it
 * (the page controls `open`).
 */
import { Button } from "@clyra/ui/components/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@clyra/ui/components/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@clyra/ui/components/dropdown-menu";
import { Input } from "@clyra/ui/components/input";
import { Label } from "@clyra/ui/components/label";
import { AlarmClock } from "lucide-react";
import { useState } from "react";
import { snoozePresets } from "../model/rows.ts";

const timeFormat = new Intl.DateTimeFormat(undefined, {
  weekday: "short",
  hour: "numeric",
  minute: "2-digit",
});

/** `YYYY-MM-DDTHH:mm` in local time, what <input type="datetime-local"> reads and writes. */
function localInputValue(d: Date): string {
  const pad = (x: number) => String(x).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function SnoozeMenu({
  open,
  onOpenChange,
  snoozed,
  disabled,
  onSnooze,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  snoozed: boolean;
  disabled: boolean;
  onSnooze: (until: Date | null) => void;
}) {
  const [custom, setCustom] = useState(false);
  const [value, setValue] = useState("");
  const now = new Date();
  const customTime = value ? new Date(value) : null;
  const customValid = customTime !== null && customTime.getTime() > Date.now();

  return (
    <>
      <DropdownMenu open={open} onOpenChange={onOpenChange}>
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            size="icon-sm"
            className="size-7 text-muted-foreground"
            aria-label="Snooze"
            title="Snooze (H)"
            disabled={disabled}
          >
            <AlarmClock className="size-4" aria-hidden="true" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" collisionPadding={8} className="w-56">
          <DropdownMenuLabel className="text-[12px] font-normal text-muted-foreground">
            Snooze until
          </DropdownMenuLabel>
          {snoozePresets(now).map((p) => (
            <DropdownMenuItem
              key={p.label}
              className="text-[13px]"
              onSelect={() => onSnooze(p.until)}
            >
              {p.label}
              <span className="ml-auto text-[12px] text-muted-foreground">
                {timeFormat.format(p.until)}
              </span>
            </DropdownMenuItem>
          ))}
          <DropdownMenuItem
            className="text-[13px]"
            onSelect={() => {
              setValue(localInputValue(new Date(Date.now() + 24 * 3_600_000)));
              setCustom(true);
            }}
          >
            Custom…
          </DropdownMenuItem>
          {snoozed && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem className="text-[13px]" onSelect={() => onSnooze(null)}>
                Unsnooze
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      <Dialog open={custom} onOpenChange={setCustom}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Snooze until</DialogTitle>
            <DialogDescription>It comes back to your inbox at this time.</DialogDescription>
          </DialogHeader>
          <form
            className="flex flex-col gap-4"
            onSubmit={(e) => {
              e.preventDefault();
              if (!customValid || !customTime) return;
              onSnooze(customTime);
              setCustom(false);
            }}
          >
            <div className="flex flex-col gap-2">
              <Label htmlFor="snooze-until">Date and time</Label>
              <Input
                id="snooze-until"
                type="datetime-local"
                value={value}
                min={localInputValue(now)}
                onChange={(e) => setValue(e.target.value)}
              />
            </div>
            <DialogFooter>
              <Button type="button" variant="ghost" onClick={() => setCustom(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={!customValid}>
                Snooze
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
