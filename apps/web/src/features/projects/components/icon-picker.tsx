/**
 * Icon and colour for a project, initiative or team: an icon from the app's set in one of the
 * colours, or an emoji.
 */
import { Popover, PopoverContent, PopoverTrigger } from "@clyra/ui/components/popover";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@clyra/ui/components/tabs";
import { cn } from "@clyra/ui/lib/utils";
import { Check } from "lucide-react";
import { type ReactElement, useState } from "react";
import { EmojiPanel, PROJECT_COLORS, PROJECT_ICONS } from "#/features/issues/index.ts";

export function ProjectIconPicker({
  icon,
  color,
  onChange,
  children,
  label = "Project icon",
}: {
  icon: string | null;
  color: string | null;
  onChange: (next: { icon: string | null; color: string | null }) => void;
  children: ReactElement;
  /** Names the popover ("Team icon"…). */
  label?: string;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const current = color ?? PROJECT_COLORS[1];
  const isEmoji = Boolean(icon && !icon.startsWith("icon:"));
  const names = Object.keys(PROJECT_ICONS).filter((n) =>
    n.includes(query.trim().toLowerCase().replace(/\s+/g, "-")),
  );

  return (
    <Popover
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (!o) setQuery("");
      }}
    >
      <PopoverTrigger asChild>{children}</PopoverTrigger>
      <PopoverContent align="start" className="w-[296px] p-0" aria-label={label}>
        <Tabs defaultValue={isEmoji ? "emoji" : "icons"} className="gap-0">
          <TabsList className="m-2 mb-0 h-8 w-[calc(100%-1rem)]">
            <TabsTrigger value="icons" className="text-[12px]">
              Icons
            </TabsTrigger>
            <TabsTrigger value="emoji" className="text-[12px]">
              Emojis
            </TabsTrigger>
          </TabsList>
          <TabsContent value="icons" className="mt-0">
            <fieldset className="flex flex-wrap gap-1.5 border-b px-3 py-2.5" aria-label="Color">
              {PROJECT_COLORS.map((c) => (
                <button
                  key={c}
                  type="button"
                  aria-label={`Color ${c}`}
                  aria-pressed={current === c}
                  onClick={() => onChange({ icon: isEmoji ? null : icon, color: c })}
                  className="flex size-5 items-center justify-center rounded-full ring-offset-2 ring-offset-popover focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                  style={{ backgroundColor: c }}
                >
                  {current === c && <Check className="size-3 text-white" aria-hidden="true" />}
                </button>
              ))}
            </fieldset>
            <div className="p-2 pb-0">
              <input
                aria-label="Search icons"
                placeholder="Search icons…"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                className="h-8 w-full rounded-md bg-transparent px-2 text-[13px] outline-none placeholder:text-muted-foreground"
              />
            </div>
            <div className="grid max-h-60 grid-cols-8 gap-0.5 overflow-y-auto p-2">
              {names.map((name) => {
                const Icon = PROJECT_ICONS[name];
                if (!Icon) return null;
                const selected = icon === `icon:${name}`;
                return (
                  <button
                    key={name}
                    type="button"
                    aria-label={name.replace(/-/g, " ")}
                    title={name.replace(/-/g, " ")}
                    aria-pressed={selected}
                    onClick={() => {
                      onChange({ icon: `icon:${name}`, color: current });
                      setOpen(false);
                    }}
                    className={cn(
                      "flex size-8 items-center justify-center rounded-md hover:bg-accent focus-visible:bg-accent focus-visible:outline-none",
                      selected && "bg-accent",
                    )}
                  >
                    <Icon className="size-4" style={{ color: current }} aria-hidden="true" />
                  </button>
                );
              })}
              {names.length === 0 && (
                <p className="col-span-8 py-6 text-center text-[13px] text-muted-foreground">
                  No icons found
                </p>
              )}
            </div>
          </TabsContent>
          <TabsContent value="emoji" className="mt-0">
            <EmojiPanel
              className="mt-2 border-t"
              onPick={(e) => {
                if (!e.emoji) return;
                onChange({ icon: e.emoji, color });
                setOpen(false);
              }}
            />
          </TabsContent>
        </Tabs>
      </PopoverContent>
    </Popover>
  );
}
