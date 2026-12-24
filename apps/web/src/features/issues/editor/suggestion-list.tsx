import { cn } from "@clyra/ui/lib/utils";
import { ReactRenderer } from "@tiptap/react";
import type { SuggestionOptions, SuggestionProps } from "@tiptap/suggestion";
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
  const listRef = useRef<HTMLDivElement>(null);
  // A new result list starts at its first item.
  // biome-ignore lint/correctness/useExhaustiveDependencies: reset when the items change
  useEffect(() => setActive(0), [items]);
  useEffect(() => {
    listRef.current
      ?.querySelector(`[data-index="${active}"]`)
      ?.scrollIntoView({ block: "nearest" });
  }, [active]);

  useImperativeHandle(ref, () => ({
    onKeyDown(event) {
      if (!items.length) return false;
      if (event.key === "ArrowDown") {
        setActive((i) => (i + 1) % items.length);
        return true;
      }
      if (event.key === "ArrowUp") {
        setActive((i) => (i - 1 + items.length) % items.length);
        return true;
      }
      if (event.key === "Enter" || event.key === "Tab") {
        const item = items[active];
        if (item) command(item);
        return true;
      }
      return false;
    },
  }));

  return (
    <div
      ref={listRef}
      role="listbox"
      aria-label={label}
      className="max-h-80 w-64 overflow-y-auto rounded-lg border bg-popover p-1 text-popover-foreground shadow-lg"
    >
      {items.length === 0 && (
        <p className="px-2 py-1.5 text-[13px] text-muted-foreground">{empty}</p>
      )}
      {items.map((item, i) => (
        <div key={item.id}>
          {i > 0 && item.group !== items[i - 1]?.group && (
            <div className="-mx-1 my-1 h-px bg-border" />
          )}
          <button
            type="button"
            role="option"
            aria-selected={i === active}
            data-index={i}
            onMouseEnter={() => setActive(i)}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => command(item)}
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
            <span className="min-w-0 flex-1 truncate">{item.title}</span>
            {item.hint && (
              <span className="font-mono text-[11px] text-muted-foreground">{item.hint}</span>
            )}
          </button>
        </div>
      ))}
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
