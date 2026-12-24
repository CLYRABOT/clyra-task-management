import { Popover, PopoverContent, PopoverTrigger } from "@clyra/ui/components/popover";
import { cn } from "@clyra/ui/lib/utils";
import { type EmojiItem, emojis } from "@tiptap/extension-emoji";
import { type ReactNode, useMemo, useState } from "react";
import { searchEmoji } from "./emoji-suggestion.ts";

const GROUPS: [string, string][] = [
  ["people & body", "Smileys & People"],
  ["animals & nature", "Animals & Nature"],
  ["food & drink", "Food & Drink"],
  ["activities", "Activities"],
  ["travel & places", "Travel & Places"],
  ["objects", "Objects"],
  ["symbols", "Symbols"],
  ["flags", "Flags"],
];

const RECENT_KEY = "clyra:recent-emoji";
const DEFAULT_RECENT = [
  "+1",
  "ok_hand",
  "pray",
  "joy",
  "heart",
  "eyes",
  "white_check_mark",
  "slightly_smiling_face",
  "smile",
  "grinning",
  "thinking",
  "sweat_smile",
  "warning",
  "confused",
  "x",
  "raised_hands",
  "tada",
  "rocket",
];

const byName = new Map(emojis.map((e) => [e.name, e]));
const grouped = GROUPS.map(([key, title]) => ({
  title,
  items: emojis.filter((e) => e.group === key && e.emoji),
}));

function readRecent(): string[] {
  try {
    const saved = JSON.parse(localStorage.getItem(RECENT_KEY) ?? "[]") as unknown;
    const names = Array.isArray(saved)
      ? saved.filter((n): n is string => typeof n === "string")
      : [];
    return [...new Set([...names, ...DEFAULT_RECENT])].slice(0, 18);
  } catch {
    return DEFAULT_RECENT;
  }
}

function remember(name: string) {
  try {
    const next = [name, ...readRecent().filter((n) => n !== name)].slice(0, 18);
    localStorage.setItem(RECENT_KEY, JSON.stringify(next));
  } catch {
    // Private mode or storage full: the picker still works, it just doesn't remember.
  }
}

/** Searchable emoji grid in a popover: frequently used first, then by category. */
export function EmojiPicker({
  onPick,
  children,
  label = "Emoji",
}: {
  onPick: (emoji: EmojiItem) => void;
  children: ReactNode;
  label?: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>{children}</PopoverTrigger>
      <PopoverContent align="start" className="w-[296px] p-0" aria-label={label}>
        <EmojiPanel
          onPick={(e) => {
            setOpen(false);
            onPick(e);
          }}
        />
      </PopoverContent>
    </Popover>
  );
}

/** The picker's content, for hosts with their own popover (the project icon picker). */
export function EmojiPanel({
  onPick,
  className,
}: {
  onPick: (emoji: EmojiItem) => void;
  className?: string;
}) {
  const [query, setQuery] = useState("");
  const [hover, setHover] = useState<EmojiItem | null>(null);
  // Read once per mount: the panel mounts each time its popover opens.
  const [recent] = useState(() =>
    readRecent()
      .map((n) => byName.get(n))
      .filter((e): e is EmojiItem => Boolean(e?.emoji)),
  );
  const results = useMemo(
    () => (query.trim() ? searchEmoji(emojis, query.trim(), 64) : null),
    [query],
  );

  const pick = (e: EmojiItem) => {
    remember(e.name);
    setQuery("");
    onPick(e);
  };

  const grid = (items: EmojiItem[]) => (
    <div className="grid grid-cols-9 gap-0.5">
      {items.map((e) => (
        <button
          key={e.name}
          type="button"
          aria-label={`:${e.shortcodes[0] ?? e.name}:`}
          title={`:${e.shortcodes[0] ?? e.name}:`}
          onMouseEnter={() => setHover(e)}
          onFocus={() => setHover(e)}
          onClick={() => pick(e)}
          className="flex size-7 items-center justify-center rounded-md text-[19px] leading-none hover:bg-accent focus-visible:bg-accent focus-visible:outline-none"
        >
          {e.emoji}
        </button>
      ))}
    </div>
  );

  return (
    <div className={className}>
      <div className="border-b p-2">
        <input
          aria-label="Search emoji"
          placeholder="Search emoji…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            const first = results?.[0];
            if (e.key === "Enter" && first) {
              e.preventDefault();
              pick(first);
            }
          }}
          className="h-8 w-full rounded-md bg-transparent px-2 text-[13px] outline-none placeholder:text-muted-foreground"
        />
      </div>
      <div className="h-72 overflow-y-auto px-2 py-1.5">
        {results ? (
          results.length ? (
            <Section title="Results">{grid(results)}</Section>
          ) : (
            <p className="px-1 py-6 text-center text-[13px] text-muted-foreground">
              No emoji found
            </p>
          )
        ) : (
          <>
            <Section title="Frequently used">{grid(recent)}</Section>
            {grouped.map((g) => (
              <Section key={g.title} title={g.title} lazy>
                {grid(g.items)}
              </Section>
            ))}
          </>
        )}
      </div>
      <div className="flex h-9 items-center gap-2 border-t px-3 text-[12px] text-muted-foreground">
        {hover ? (
          <>
            <span className="text-[18px] leading-none">{hover.emoji}</span>
            <span className="truncate">:{hover.shortcodes[0] ?? hover.name}:</span>
          </>
        ) : (
          "Pick an emoji"
        )}
      </div>
    </div>
  );
}

function Section({
  title,
  lazy,
  children,
}: {
  title: string;
  lazy?: boolean;
  children: ReactNode;
}) {
  return (
    <section
      aria-label={title}
      className={cn(
        "pb-2",
        lazy && "[content-visibility:auto] [contain-intrinsic-size:auto_240px]",
      )}
    >
      <h3 className="px-1 pt-1 pb-1.5 text-[12px] font-medium text-muted-foreground">{title}</h3>
      {children}
    </section>
  );
}
