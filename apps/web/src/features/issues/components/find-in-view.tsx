import type { SyncedIssue } from "@clyra/domain";
import { Store, useStore } from "@tanstack/react-store";
import { Search, X } from "lucide-react";
import { useEffect, useMemo, useRef } from "react";

/**
 * Find in view (S5): Ctrl/⌘+F filters the issues on screen by title. Transient: never saved
 * into the view, cleared by Esc and when the view goes away.
 */
const findStore = new Store({ open: false, text: "" });
const setFind = (patch: Partial<{ open: boolean; text: string }>) =>
  findStore.setState((s) => ({ ...s, ...patch }));

export function useFindFiltered(issues: SyncedIssue[]): SyncedIssue[] {
  const text = useStore(findStore, (s) => s.text.trim().toLowerCase());
  return useMemo(
    () => (text ? issues.filter((i) => i.title.toLowerCase().includes(text)) : issues),
    [issues, text],
  );
}

/** Mount in each view; renders the box while finding. */
export function FindBar() {
  const { open, text } = useStore(findStore, (s) => s);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== "f" || !(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey)
        return;
      const t = e.target as HTMLElement | null;
      // Editors and other fields keep the browser's own find.
      if (t?.closest("textarea, select, [contenteditable=true], [role=dialog]")) return;
      if (t?.closest("input") && t !== input.current) return;
      e.preventDefault();
      setFind({ open: true });
      requestAnimationFrame(() => input.current?.select());
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      setFind({ open: false, text: "" });
    };
  }, []);

  if (!open) return null;
  return (
    <div className="flex h-9 shrink-0 items-center gap-2 border-b bg-subtle/60 px-4 md:px-5">
      <Search className="size-3.5 text-muted-foreground" aria-hidden="true" />
      <input
        ref={input}
        aria-label="Find in view"
        placeholder="Find in view…"
        className="h-7 min-w-0 flex-1 bg-transparent text-[13px] outline-none"
        value={text}
        onChange={(e) => setFind({ text: e.target.value })}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.preventDefault();
            setFind({ open: false, text: "" });
          }
        }}
      />
      <button
        type="button"
        aria-label="Close find"
        className="rounded-sm text-muted-foreground hover:text-foreground"
        onClick={() => setFind({ open: false, text: "" })}
      >
        <X className="size-3.5" aria-hidden="true" />
      </button>
    </div>
  );
}
