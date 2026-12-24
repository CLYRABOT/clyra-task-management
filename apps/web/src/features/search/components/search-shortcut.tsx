import { useNavigate } from "@tanstack/react-router";
import { useShell } from "#/shared/lib/shell-store.ts";
import { useShortcut } from "#/shared/lib/shortcuts.ts";
import { useCurrentWorkspace } from "#/shared/lib/use-workspace.ts";

/** `/` opens the search screen from anywhere in the app. In settings mode it searches settings. */
export function SearchShortcut() {
  const workspace = useCurrentWorkspace();
  const navigate = useNavigate();
  const inApp = useShell((s) => s.mode === "app");
  useShortcut(
    { id: "open-search", keys: "/", label: "Search", group: "Navigation" },
    () => void navigate({ to: "/$workspace/search", params: { workspace: workspace.urlKey } }),
    inApp,
  );
  return null;
}
