import { Store, useSelector } from "@tanstack/react-store";
import { useEffect, useRef } from "react";

/**
 * App-wide keyboard shortcuts: two-key sequences ("g i") and modifier chords ("alt+shift+q"),
 * from one capture-phase listener. They're ignored while typing in a field or editor and while a
 * dialog or menu has focus. The registry is also what a shortcut help sheet lists.
 */
export type ShortcutDef = {
  id: string;
  /** Space-separated keys: "g i" (press g, then i within 800 ms) or one chord "alt+shift+q". */
  keys: string;
  label: string;
  /** Heading the help sheet groups it under. */
  group: string;
};

type Entry = ShortcutDef & { run: () => void };

const SEQUENCE_MS = 800;

const registry = new Store<ShortcutDef[]>([]);
const handlers = new Map<string, Entry>();

const sync = () =>
  registry.setState(() =>
    [...handlers.values()].map(({ id, keys, label, group }) => ({ id, keys, label, group })),
  );

const PUNCTUATION: Record<string, string> = { Period: ".", Comma: "," };

/** "Alt+Shift+Q" from a key event, using the physical key so Alt on macOS doesn't change it. */
export function chordOf(e: KeyboardEvent): string {
  // Shift turns "." into ">" on most layouts, so these keys go by their physical position too.
  const code = e.code.startsWith("Key")
    ? e.code.slice(3).toLowerCase()
    : e.code.startsWith("Digit")
      ? e.code.slice(5)
      : (PUNCTUATION[e.code] ?? e.key.toLowerCase());
  const mods = [e.ctrlKey && "ctrl", e.metaKey && "meta", e.altKey && "alt", e.shiftKey && "shift"];
  return [...mods.filter(Boolean), code].join("+");
}

/**
 * The names a key event can match: its chord, and for a symbol typed with at most Shift ("#",
 * "?") the symbol itself, since which physical key types it depends on the keyboard layout.
 */
export function chordsOf(e: KeyboardEvent): string[] {
  const chord = chordOf(e);
  const symbol =
    e.key.length === 1 && !/[\p{L}\p{N}\s]/u.test(e.key) && !e.ctrlKey && !e.metaKey && !e.altKey;
  return symbol && e.key !== chord ? [chord, e.key] : [chord];
}

/** Checkboxes, radios and buttons take focus but aren't typed into, so shortcuts still work. */
const NOT_TYPED = ["checkbox", "radio", "button", "submit", "reset", "range", "color", "file"];

export function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const field = target.closest("input, textarea, select, [contenteditable=true]");
  if (field instanceof HTMLInputElement && NOT_TYPED.includes(field.type)) return false;
  return Boolean(field);
}

/** A dialog or menu is open: their own keys win. */
const overlayOpen = () =>
  Boolean(document.querySelector("[role=dialog], [role=alertdialog], [role=menu]"));

let pending: { key: string; at: number } | null = null;

function onKeyDown(e: KeyboardEvent) {
  if (e.defaultPrevented || e.repeat || isTypingTarget(e.target) || overlayOpen()) {
    pending = null;
    return;
  }
  if (["Shift", "Alt", "Control", "Meta"].includes(e.key)) return;
  const names = chordsOf(e);
  const chord = names[0] as string;
  const entries = [...handlers.values()];
  const now = Date.now();
  const live = pending && now - pending.at < SEQUENCE_MS ? pending.key : null;
  const hit =
    (live && entries.find((s) => names.some((n) => s.keys === `${live} ${n}`))) ||
    entries.find((s) => names.includes(s.keys));
  if (hit) {
    pending = null;
    e.preventDefault();
    // Stops single-key page shortcuts (F, I…) from also acting on the second key.
    e.stopPropagation();
    hit.run();
    return;
  }
  pending = entries.some((s) => s.keys.startsWith(`${chord} `)) ? { key: chord, at: now } : null;
}

let listening = false;
function ensureListener() {
  if (listening || typeof window === "undefined") return;
  listening = true;
  window.addEventListener("keydown", onKeyDown, true);
}

/** Register a shortcut while the component is mounted. `run` may change between renders. */
export function useShortcut(def: ShortcutDef, run: () => void, enabled = true) {
  const latest = useRef(run);
  latest.current = run;
  const { id, label, group } = def;
  // Key events come in lowercase ("shift+h"), so "Shift+H" must too, or it never matches.
  const keys = def.keys.toLowerCase();
  useEffect(() => {
    if (!enabled) return;
    ensureListener();
    handlers.set(id, { id, keys, label, group, run: () => latest.current() });
    sync();
    return () => {
      handlers.delete(id);
      sync();
    };
  }, [id, keys, label, group, enabled]);
}

/** Every registered shortcut, for a help sheet or menu hints. */
export function useShortcutList(): ShortcutDef[] {
  return useSelector(registry, (s) => s);
}

/** How a shortcut is written in the UI: "G then I", "Alt+Shift+Q". */
export function formatShortcut(keys: string): string[] {
  return keys.split(" ").map((k) =>
    k
      .split("+")
      .map((p) => (p.length === 1 ? p.toUpperCase() : p[0]?.toUpperCase() + p.slice(1)))
      .join("+"),
  );
}
