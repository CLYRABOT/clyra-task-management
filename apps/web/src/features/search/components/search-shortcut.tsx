import { useNavigate } from "@tanstack/react-router";
import { useEffect } from "react";
import { useCurrentWorkspace } from "#/shared/lib/use-workspace.ts";

/** `/` opens the search screen from anywhere in the app (not while typing). Mount once. */
export function SearchShortcut() {
  const workspace = useCurrentWorkspace();
  const navigate = useNavigate();
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "/" || e.metaKey || e.ctrlKey || e.altKey || e.defaultPrevented) return;
      const t = e.target as HTMLElement | null;
      if (t?.closest("input, textarea, select, [contenteditable=true], [role=dialog]")) return;
      e.preventDefault();
      void navigate({ to: "/$workspace/search", params: { workspace: workspace.urlKey } });
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [navigate, workspace.urlKey]);
  return null;
}
