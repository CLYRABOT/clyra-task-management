/**
 * "Save view" beside the display options: saves what the list shows as a new view. Alt+V does
 * the same while the button is shown.
 */
import { Button } from "@clyra/ui/components/button";
import { BookmarkPlus } from "lucide-react";
import { useEffect, useState } from "react";
import type { SaveViewProps } from "#/shared/lib/save-view-slot.tsx";
import { ViewEditorDialog } from "./view-editor-dialog.tsx";

export function SaveViewButtonImpl({ kind, filter, display, teamId, enabled }: SaveViewProps) {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!enabled) return;
    const onKey = (e: KeyboardEvent) => {
      // e.code, not e.key: Alt+V types "√" on a Mac keyboard.
      if (!e.altKey || e.metaKey || e.ctrlKey || e.code !== "KeyV") return;
      const t = e.target as HTMLElement | null;
      if (t?.closest("input, textarea, select, [contenteditable=true]")) return;
      e.preventDefault();
      setOpen(true);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [enabled]);

  if (!enabled) return null;
  return (
    <>
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label="Save view"
        title="Save view (Alt+V)"
        className="size-7 text-muted-foreground"
        onClick={() => setOpen(true)}
      >
        <BookmarkPlus className="size-3.5" aria-hidden="true" />
      </Button>
      {open && (
        <ViewEditorDialog
          open={open}
          onOpenChange={setOpen}
          target={{ mode: "create", kind, filter, display, teamId: teamId ?? null }}
        />
      )}
    </>
  );
}
