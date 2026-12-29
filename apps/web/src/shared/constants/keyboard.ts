/** Apple keyboards: shortcut captions show ⌘ and ⌥ there instead of Ctrl and Alt. */
export const IS_MAC =
  typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);

/** The primary modifier's caption, for menus and tooltips ("⌘" or "Ctrl"). */
export const MOD_KEY = IS_MAC ? "⌘" : "Ctrl";
