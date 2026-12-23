import {
  DEFAULT_PREFERENCES,
  type Preferences,
  type PreferencesPatch,
  readPreferences,
} from "@clyra/domain";
import { Store, useSelector } from "@tanstack/react-store";

/**
 * Personal appearance (theme). The server keeps it on the user so it follows you across devices;
 * localStorage keeps a copy so the first paint already has the right theme (see THEME_BOOT_SCRIPT).
 */
const STORAGE_KEY = "clyra:appearance";

function cached(): Preferences {
  if (typeof localStorage === "undefined") return DEFAULT_PREFERENCES;
  try {
    return readPreferences(JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null"));
  } catch {
    return DEFAULT_PREFERENCES;
  }
}

export const themeStore = new Store<Preferences>(cached());

const darkQuery = () =>
  typeof matchMedia === "undefined" ? null : matchMedia("(prefers-color-scheme: dark)");

/** Whether the OS is in dark mode; a store so components re-render when it flips. */
const systemDark = new Store<boolean>(!!darkQuery()?.matches);

export function isDark(p: Preferences, osDark = systemDark.state): boolean {
  return p.appearance === "dark" || (p.appearance === "system" && osDark);
}

function apply(p: Preferences) {
  if (typeof document === "undefined") return;
  const html = document.documentElement;
  const dark = isDark(p);
  html.classList.toggle("dark", dark);
  html.style.colorScheme = dark ? "dark" : "light";
  html.dataset.accent = p.accent;
  html.dataset.density = p.density;
  html.dataset.layout = p.layout;
  html.dataset.font = p.font;
  document
    .querySelector('meta[name="theme-color"]')
    ?.setAttribute("content", dark ? "#18181b" : "#ffffff");
}

let started = false;
/** Apply the theme now and on every change; follow the OS while appearance is "system". */
export function startTheme() {
  if (started || typeof window === "undefined") return;
  started = true;
  apply(themeStore.state);
  themeStore.subscribe(() => {
    apply(themeStore.state);
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(themeStore.state));
    } catch {
      // Private mode or full storage: the theme still applies, it just isn't cached.
    }
  });
  window.addEventListener("pagehide", flushPreferences);
  darkQuery()?.addEventListener("change", (e) => {
    systemDark.setState(() => e.matches);
    if (themeStore.state.appearance === "system") apply(themeStore.state);
  });
}

/** Take the server's copy (from /me) unless it matches what is already showing. */
export function syncThemeFromServer(raw: unknown) {
  // A /me fetched before our own save landed would undo the change the user just made.
  if (saving > 0 || Object.keys(unsaved).length > 0) return;
  const next = readPreferences(raw);
  const cur = themeStore.state;
  if ((Object.keys(next) as (keyof Preferences)[]).some((k) => next[k] !== cur[k])) {
    themeStore.setState(() => next);
  }
}

let saveTimer: ReturnType<typeof setTimeout> | undefined;
let unsaved: PreferencesPatch = {};
let saving = 0;

/** Send whatever hasn't been saved yet. keepalive lets it finish even if the page is closing. */
export function flushPreferences() {
  clearTimeout(saveTimer);
  if (Object.keys(unsaved).length === 0) return;
  const body = unsaved;
  unsaved = {};
  saving++;
  // Losing a theme save isn't worth an error toast: the local copy still holds it.
  void fetch("/api/v1/me/preferences", {
    method: "PATCH",
    credentials: "include",
    keepalive: true,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  })
    .catch(() => {})
    .finally(() => saving--);
}

/** Change the theme straight away and save it (batched, so clicking through options is cheap). */
export function setPreferences(patch: PreferencesPatch) {
  themeStore.setState((s) => ({ ...s, ...patch }));
  unsaved = { ...unsaved, ...patch };
  clearTimeout(saveTimer);
  saveTimer = setTimeout(flushPreferences, 400);
}

export function resetPreferences() {
  setPreferences(DEFAULT_PREFERENCES);
}

export function usePreferences(): Preferences {
  return useSelector(themeStore, (s) => s);
}

export function useIsDark(): boolean {
  const prefs = usePreferences();
  return isDark(
    prefs,
    useSelector(systemDark, (d) => d),
  );
}

/**
 * Runs in <head> before the app: paints the cached theme so a dark-mode user never sees a white
 * flash. Kept tiny and dependency-free; startTheme() takes over once the app loads.
 */
export const THEME_BOOT_SCRIPT = `(function(){try{var p=JSON.parse(localStorage.getItem(${JSON.stringify(
  STORAGE_KEY,
)})||"{}"),h=document.documentElement,d=p.appearance==="dark"||(p.appearance!=="light"&&matchMedia("(prefers-color-scheme: dark)").matches);h.classList.toggle("dark",d);h.style.colorScheme=d?"dark":"light";["accent","density","layout","font"].forEach(function(k){if(typeof p[k]==="string")h.dataset[k]=p[k]})}catch(e){}})();`;
