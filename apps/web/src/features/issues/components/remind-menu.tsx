/**
 * "Remind me": the menu of times (a typed time, quick choices, Custom…), the header badge that
 * shows a set reminder, and the Custom dialog. Used by documents and issues.
 */
import {
  parseReminderTime,
  type ReminderTarget,
  reminderDistance,
  reminderPresets,
} from "@clyra/domain";
import { Button } from "@clyra/ui/components/button";
import { Calendar } from "@clyra/ui/components/calendar";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@clyra/ui/components/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@clyra/ui/components/dropdown-menu";
import { Input } from "@clyra/ui/components/input";
import { Label } from "@clyra/ui/components/label";
import { toast } from "@clyra/ui/components/sonner";
import { AlarmClock, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useShortcut } from "#/shared/lib/shortcuts.ts";
import { cancelReminder, setReminder, useReminderFor } from "../data/reminders.ts";

const whenFormat = new Intl.DateTimeFormat(undefined, {
  weekday: "short",
  day: "numeric",
  month: "short",
  hour: "numeric",
  minute: "2-digit",
});
export const formatReminder = (d: Date) => whenFormat.format(d);

/** Re-renders every `ms`, for text that depends on the time ("12 hours from now"). */
function useNow(ms = 30_000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(t);
  }, [ms]);
  return now;
}

/**
 * Set, move and cancel the viewer's reminder on one thing. `pick` toasts the outcome; failures
 * are toasted by the sync engine.
 */
export function useReminder(workspaceId: string, target: ReminderTarget) {
  const reminder = useReminderFor(workspaceId, target);
  return {
    reminder,
    pick: (at: Date) => {
      void setReminder(workspaceId, target, at).then(
        () => toast.success(`Reminder set for ${formatReminder(at)}`),
        () => {},
      );
    },
    cancel: () => {
      if (!reminder) return;
      void cancelReminder(workspaceId, reminder.id).then(
        () => toast.success("Reminder cancelled"),
        () => {},
      );
    },
  };
}

/**
 * The times to pick from, as menu items: a box that understands "4 pm" or "in 2 weeks", the
 * quick choices with their dates, and Custom…. Goes inside a DropdownMenu(Sub)Content.
 */
export function RemindMeItems({
  onPick,
  onCustom,
}: {
  onPick: (at: Date) => void;
  onCustom: () => void;
}) {
  const [text, setText] = useState("");
  const typed = useRef<HTMLDivElement>(null);
  const now = new Date();
  const parsed = text.trim() ? parseReminderTime(text, now) : null;
  return (
    <>
      <input
        aria-label="Remind me at"
        placeholder="Try: 4 pm, 2 days, in 5 weeks…"
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && parsed) {
            e.preventDefault();
            // Selecting the item closes the whole menu, as a click would.
            typed.current?.click();
            return;
          }
          // Letters are for the box: the menu's type-ahead would jump to an item instead.
          if (!["ArrowDown", "ArrowUp", "Escape", "Tab"].includes(e.key)) e.stopPropagation();
        }}
        className="h-9 w-full border-b bg-transparent px-2.5 text-[13px] outline-none placeholder:text-muted-foreground"
      />
      <div className="p-1">
        {text.trim() ? (
          parsed ? (
            <DropdownMenuItem ref={typed} onSelect={() => onPick(parsed)}>
              <AlarmClock aria-hidden="true" />
              {formatReminder(parsed)}
            </DropdownMenuItem>
          ) : (
            <p className="px-2 py-1.5 text-[13px] text-muted-foreground">
              Try "tomorrow 9am" or "in 3 days"
            </p>
          )
        ) : (
          <>
            {reminderPresets(now).map((p) => (
              <DropdownMenuItem
                key={p.id}
                className="whitespace-nowrap"
                onSelect={() => onPick(p.at)}
              >
                <AlarmClock aria-hidden="true" />
                {p.label}
                <span className="ml-auto pl-6 text-xs text-muted-foreground">
                  {formatReminder(p.at)}
                </span>
              </DropdownMenuItem>
            ))}
            <DropdownMenuItem onSelect={onCustom}>
              <AlarmClock aria-hidden="true" />
              Custom…
            </DropdownMenuItem>
          </>
        )}
      </div>
    </>
  );
}

/** "Remind me ⇧H ›" and, when one is set, "Cancel reminder", for a `···` menu. */
export function RemindMeMenuItems({
  workspaceId,
  target,
  onCustom,
}: {
  workspaceId: string;
  target: ReminderTarget;
  onCustom: () => void;
}) {
  const { reminder, pick, cancel } = useReminder(workspaceId, target);
  return (
    <>
      <DropdownMenuSub>
        <DropdownMenuSubTrigger>
          <AlarmClock aria-hidden="true" />
          {reminder ? "Reschedule reminder" : "Remind me"}
          <DropdownMenuShortcut>⇧H</DropdownMenuShortcut>
        </DropdownMenuSubTrigger>
        <DropdownMenuSubContent className="w-[22rem] p-0">
          <RemindMeItems onPick={pick} onCustom={onCustom} />
        </DropdownMenuSubContent>
      </DropdownMenuSub>
      {reminder && (
        <DropdownMenuItem onSelect={cancel}>
          <X aria-hidden="true" />
          Cancel reminder
        </DropdownMenuItem>
      )}
    </>
  );
}

/**
 * The header's reminder badge ("12 hours from now"), with Reschedule and Cancel. Shift+H opens
 * the times here too, with or without a reminder set.
 */
export function ReminderBadge({
  workspaceId,
  target,
  onCustom,
}: {
  workspaceId: string;
  target: ReminderTarget;
  onCustom: () => void;
}) {
  const { reminder, pick, cancel } = useReminder(workspaceId, target);
  const [open, setOpen] = useState(false);
  // Shift+H shows the times right away; a click on the badge shows Reschedule and Cancel.
  const [times, setTimes] = useState(false);
  // Custom… opens its dialog once the menu has closed and stopped handing focus back.
  const customAfterClose = useRef(false);
  const custom = () => {
    customAfterClose.current = true;
  };
  const afterClose = (e: Event) => {
    if (!customAfterClose.current) return;
    customAfterClose.current = false;
    e.preventDefault();
    onCustom();
  };
  const now = useNow();
  useShortcut(
    { id: "reminder.set", keys: "Shift+H", label: "Remind me", group: "Reminders" },
    () => {
      setTimes(true);
      setOpen(true);
    },
  );
  const at = reminder ? new Date(reminder.remindAt) : null;
  return (
    <DropdownMenu
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (!o) setTimes(false);
      }}
    >
      <DropdownMenuTrigger asChild>
        {at ? (
          <Button
            variant="outline"
            size="xs"
            className="h-7 gap-1.5 rounded-full border-primary/30 px-2.5 text-primary hover:text-primary"
            aria-label={`Reminder ${formatReminder(at)}`}
            title={formatReminder(at)}
          >
            <AlarmClock className="size-3.5" aria-hidden="true" />
            {reminderDistance(at, new Date(now))}
          </Button>
        ) : (
          // Nothing to show until a reminder is set; Shift+H opens the menu from here.
          <span aria-hidden="true" className="size-0" />
        )}
      </DropdownMenuTrigger>
      {times || !reminder ? (
        <DropdownMenuContent align="end" className="w-[22rem] p-0" onCloseAutoFocus={afterClose}>
          <RemindMeItems onPick={pick} onCustom={custom} />
        </DropdownMenuContent>
      ) : (
        <DropdownMenuContent align="end" className="w-64" onCloseAutoFocus={afterClose}>
          <DropdownMenuSub>
            <DropdownMenuSubTrigger>
              <AlarmClock aria-hidden="true" />
              Reschedule reminder
              <DropdownMenuShortcut>⇧H</DropdownMenuShortcut>
            </DropdownMenuSubTrigger>
            <DropdownMenuSubContent className="w-[22rem] p-0">
              <RemindMeItems onPick={pick} onCustom={custom} />
            </DropdownMenuSubContent>
          </DropdownMenuSub>
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={cancel}>
            <X aria-hidden="true" />
            Cancel reminder
          </DropdownMenuItem>
        </DropdownMenuContent>
      )}
    </DropdownMenu>
  );
}

const pad = (n: number) => String(n).padStart(2, "0");

/** Custom…: a day on the calendar and a time. */
export function CustomReminderDialog({
  open,
  onOpenChange,
  workspaceId,
  target,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  workspaceId: string;
  target: ReminderTarget;
}) {
  const { reminder, pick } = useReminder(workspaceId, target);
  const initial = reminder ? new Date(reminder.remindAt) : reminderPresets()[2]?.at;
  const [day, setDay] = useState<Date | undefined>(initial);
  const [time, setTime] = useState(
    initial ? `${pad(initial.getHours())}:${pad(initial.getMinutes())}` : "09:00",
  );
  const at = (() => {
    if (!day) return null;
    const [h, m] = time.split(":").map(Number);
    const d = new Date(day);
    d.setHours(h ?? 9, m ?? 0, 0, 0);
    return d;
  })();
  const valid = at !== null && at.getTime() > Date.now();
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="w-auto max-w-none">
        <DialogHeader>
          <DialogTitle>Remind me</DialogTitle>
        </DialogHeader>
        <Calendar
          mode="single"
          selected={day}
          onSelect={setDay}
          disabled={{ before: new Date(new Date().setHours(0, 0, 0, 0)) }}
          className="mx-auto"
        />
        <div className="flex items-center gap-3">
          <Label htmlFor="reminder-time" className="text-[13px]">
            Time
          </Label>
          <Input
            id="reminder-time"
            type="time"
            value={time}
            onChange={(e) => setTime(e.target.value)}
            className="h-8 w-32 text-[13px]"
          />
        </div>
        <DialogFooter>
          <Button variant="ghost" size="sm" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button
            size="sm"
            disabled={!valid}
            onClick={() => {
              if (!at || !valid) return;
              pick(at);
              onOpenChange(false);
            }}
          >
            {at && valid ? `Remind me ${formatReminder(at)}` : "Pick a future time"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
