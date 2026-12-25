import { cn } from "@clyra/ui/lib/utils";
import { ReactRenderer } from "@tiptap/react";
import type { SuggestionOptions, SuggestionProps } from "@tiptap/suggestion";
import { ChevronLeft, ChevronRight } from "lucide-react";
import {
  type ComponentType,
  forwardRef,
  type ReactNode,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from "react";

export type ListItem = {
  id: string;
  title: string;
  icon?: ReactNode;
  /** Shortcut or markdown hint shown on the right. */
  hint?: string;
  /** Items with different groups get a separator between them. */
  group?: string;
  /** Shown above the first item of its group (mentions: "Users", "Issues"…). */
  heading?: string;
  /** Muted text before the title, such as an issue identifier or "Team:". */
  detail?: string;
  /** Picking this opens a nested list instead (a team's members); ← goes back. */
  children?: ListItem[];
  /** Shown beside the list while this item is active, such as a profile card. */
  preview?: ReactNode;
};

export type ListHandle = { onKeyDown: (event: KeyboardEvent) => boolean };

type ListProps<I extends ListItem> = {
  items: I[];
  command: (item: I) => void;
  label: string;
  empty?: string;
};

/** The popup list behind `/` commands and `:` emoji: arrow keys, Enter/Tab, click. */
export const SuggestionList = forwardRef<ListHandle, ListProps<ListItem>>(function SuggestionList(
  { items, command, label, empty = "No results" },
  ref,
) {
  const [active, setActive] = useState(0);
  const [drill, setDrill] = useState<ListItem | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const shown = drill?.children ?? items;
  // A new result list starts at its first item, outside any nested list.
  // biome-ignore lint/correctness/useExhaustiveDependencies: reset when the items change
  useEffect(() => {
    setActive(0);
    setDrill(null);
  }, [items]);
  const pick = (item: ListItem) => {
    if (item.children) {
      setDrill(item);
      setActive(0);
    } else command(item);
  };
  useEffect(() => {
    listRef.current
      ?.querySelector(`[data-index="${active}"]`)
      ?.scrollIntoView({ block: "nearest" });
  }, [active]);

  useImperativeHandle(ref, () => ({
    onKeyDown(event) {
      if (drill && event.key === "ArrowLeft") {
        setActive(Math.max(0, items.indexOf(drill)));
        setDrill(null);
        return true;
      }
      if (!shown.length) return false;
      if (event.key === "ArrowDown") {
        setActive((i) => (i + 1) % shown.length);
        return true;
      }
      if (event.key === "ArrowUp") {
        setActive((i) => (i - 1 + shown.length) % shown.length);
        return true;
      }
      const item = shown[active];
      if (event.key === "ArrowRight" && item?.children) {
        pick(item);
        return true;
      }
      if (event.key === "Enter" || event.key === "Tab") {
        if (item) pick(item);
        return true;
      }
      return false;
    },
  }));

  const wide = items.some((i) => i.heading);
  const preview = shown[active]?.preview;
  return (
    <div className="flex items-start gap-2">
      <div
        ref={listRef}
        role="listbox"
        aria-label={drill ? `${label}: ${drill.title}` : label}
        className={cn(
          "max-h-80 overflow-y-auto rounded-lg border bg-popover p-1 text-popover-foreground shadow-lg",
          wide ? "w-80" : "w-64",
        )}
      >
        {drill && (
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => setDrill(null)}
            className="flex w-full items-center gap-1.5 rounded-md px-2 py-1 text-left text-[12px] text-muted-foreground hover:text-foreground"
          >
            <ChevronLeft className="size-3.5" aria-hidden="true" />
            {drill.detail} {drill.title}
          </button>
        )}
        {shown.length === 0 && (
          <p className="px-2 py-1.5 text-[13px] text-muted-foreground">{empty}</p>
        )}
        {shown.map((item, i) => {
          const prev = shown[i - 1];
          const newGroup = i > 0 && item.group !== prev?.group;
          return (
            <div key={`${item.group ?? ""}:${item.id}`}>
              {newGroup && <div className="-mx-1 my-1 h-px bg-border" />}
              {item.heading && (i === 0 || newGroup) && (
                <p className="px-2 pt-1.5 pb-1 text-[12px] font-medium text-muted-foreground">
                  {item.heading}
                </p>
              )}
              <button
                type="button"
                role="option"
                aria-selected={i === active}
                data-index={i}
                onMouseEnter={() => setActive(i)}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => pick(item)}
                className={cn(
                  "flex w-full items-center gap-2.5 rounded-md px-2 py-1.5 text-left text-[13px]",
                  i === active && "bg-accent text-accent-foreground",
                )}
              >
                {item.icon && (
                  <span className="flex size-5 shrink-0 items-center justify-center text-muted-foreground [&_svg]:size-4">
                    {item.icon}
                  </span>
                )}
                {item.detail && (
                  <span className="shrink-0 text-muted-foreground tabular-nums">{item.detail}</span>
                )}
                <span className="min-w-0 flex-1 truncate">{item.title}</span>
                {item.hint && (
                  <span className="font-mono text-[11px] text-muted-foreground">{item.hint}</span>
                )}
                {item.children && (
                  <ChevronRight className="size-3.5 text-muted-foreground" aria-hidden="true" />
                )}
              </button>
            </div>
          );
        })}
      </div>
      {preview && (
        <div className="hidden w-72 rounded-lg border bg-popover text-[13px] text-popover-foreground shadow-lg sm:block">
          {preview}
        </div>
      )}
    </div>
  );
});

/**
 * `render` for a Tiptap suggestion: mounts the list in a floating element that Tiptap keeps
 * anchored to the cursor.
 */
export function listRenderer<I extends ListItem>(
  label: string,
  empty?: string,
): NonNullable<SuggestionOptions<I, I>["render"]> {
  return () => {
    let renderer: ReactRenderer<ListHandle, ListProps<I>> | null = null;
    let unmount: (() => void) | null = null;
    const propsOf = (p: SuggestionProps<I, I>): ListProps<I> => ({
      items: p.items,
      command: p.command,
      label,
      empty,
    });
    return {
      onStart(props) {
        renderer = new ReactRenderer(SuggestionList as unknown as ComponentType<ListProps<I>>, {
          props: propsOf(props),
          editor: props.editor,
          className: "rich-text-popup",
        });
        unmount = props.mount(renderer.element as HTMLElement);
      },
      onUpdate(props) {
        renderer?.updateProps(propsOf(props));
      },
      onKeyDown({ event }) {
        if (event.key === "Escape") return false;
        return renderer?.ref?.onKeyDown(event) ?? false;
      },
      onExit() {
        unmount?.();
        renderer?.destroy();
        renderer = null;
      },
    };
  };
}
