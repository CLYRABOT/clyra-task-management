/**
 * The desktop sidebar's frame. Open, it sits beside the main panel and its right edge drags to
 * resize (a click collapses it). Collapsed, the same sidebar waits off-screen and slides in as a
 * floating panel while the pointer is at the window's left edge. One instance serves both, so
 * peeking never mounts the sidebar again, and only transforms and one width animate.
 */
import { Kbd } from "@clyra/ui/components/kbd";
import { Tooltip, TooltipContent, TooltipTrigger } from "@clyra/ui/components/tooltip";
import { cn } from "@clyra/ui/lib/utils";
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { clampSidebarWidth, setShell, shellStore, useShell } from "#/shared/lib/shell-store.ts";
import { useShortcut } from "#/shared/lib/shortcuts.ts";

/** How long the pointer may be away before a peeking sidebar slides back. */
const LEAVE_DELAY = 250;
/** Movement (px) that turns a press on the edge into a drag instead of a click. */
const DRAG_THRESHOLD = 3;

export function SidebarFrame({
  children,
  collapsible,
}: {
  children: ReactNode;
  /** Settings mode keeps its sidebar open. */
  collapsible: boolean;
}) {
  const storedCollapsed = useShell((s) => s.sidebarCollapsed);
  const width = useShell((s) => s.sidebarWidth);
  const collapsed = collapsible && storedCollapsed;
  const [peek, setPeek] = useState(false);
  const [resizing, setResizing] = useState(false);
  const frameRef = useRef<HTMLDivElement>(null);
  const asideRef = useRef<HTMLElement>(null);
  const leaveTimer = useRef<number | undefined>(undefined);

  const toggle = useCallback(() => {
    setPeek(false);
    setShell({ sidebarCollapsed: !shellStore.state.sidebarCollapsed });
  }, []);
  useShortcut(
    { id: "toggle-sidebar", keys: "[", label: "Toggle sidebar", group: "Navigation" },
    toggle,
    collapsible,
  );

  useEffect(() => {
    if (!collapsed) setPeek(false);
  }, [collapsed]);
  useEffect(() => () => window.clearTimeout(leaveTimer.current), []);

  const show = () => {
    window.clearTimeout(leaveTimer.current);
    setPeek(true);
  };
  const hide = () => {
    window.clearTimeout(leaveTimer.current);
    leaveTimer.current = window.setTimeout(function check() {
      // A menu opened from the sidebar (workspace, team…) renders outside it: stay while one is
      // open, or the menu would vanish with the panel under the pointer.
      const menuOpen = asideRef.current?.querySelector('[aria-haspopup][aria-expanded="true"]');
      if (menuOpen || document.querySelector("[role=menu]")) {
        leaveTimer.current = window.setTimeout(check, LEAVE_DELAY);
        return;
      }
      setPeek(false);
    }, LEAVE_DELAY);
  };

  // Resizing writes the width straight to a CSS variable, so dragging re-renders nothing; the
  // store (and localStorage) gets the final width on release.
  const onPointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const handle = e.currentTarget;
    handle.setPointerCapture(e.pointerId);
    const startX = e.clientX;
    let next = width;
    let dragged = false;
    const move = (ev: PointerEvent) => {
      if (!dragged && Math.abs(ev.clientX - startX) < DRAG_THRESHOLD) return;
      if (!dragged) {
        dragged = true;
        setResizing(true);
      }
      next = clampSidebarWidth(width + ev.clientX - startX);
      frameRef.current?.style.setProperty("--sidebar-width", `${next}px`);
    };
    const up = () => {
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("pointerup", up);
      handle.removeEventListener("pointercancel", up);
      if (dragged) {
        setResizing(false);
        setShell({ sidebarWidth: next });
      } else {
        toggle();
      }
    };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", up);
    handle.addEventListener("pointercancel", up);
  };

  const floating = collapsed;
  const visible = !collapsed || peek;

  return (
    <div
      ref={frameRef}
      className={cn(
        "relative hidden shrink-0 md:block",
        !resizing && "transition-[width] duration-200 ease-out motion-reduce:transition-none",
      )}
      style={
        {
          "--sidebar-width": `${width}px`,
          width: collapsed ? 0 : "var(--sidebar-width)",
        } as React.CSSProperties
      }
    >
      {/* The strip at the window's edge that brings a collapsed sidebar out. */}
      {collapsed && (
        <div
          aria-hidden="true"
          className="fixed inset-y-0 left-0 z-40 w-2"
          onPointerEnter={show}
          onPointerLeave={hide}
        />
      )}
      <aside
        ref={asideRef}
        aria-label="Sidebar"
        inert={floating && !peek ? true : undefined}
        onPointerEnter={floating ? show : undefined}
        onPointerLeave={floating ? hide : undefined}
        className={cn(
          "fixed z-50 bg-sidebar text-sidebar-foreground will-change-transform",
          !resizing &&
            "transition-[transform,top,bottom,left,border-radius,box-shadow] duration-200 ease-out motion-reduce:transition-none",
          floating
            ? "top-2 bottom-2 left-2 overflow-hidden rounded-xl border shadow-2xl"
            : "top-0 bottom-0 left-0",
        )}
        style={{
          width: "var(--sidebar-width)",
          transform: visible ? "translateX(0)" : "translateX(calc(-100% - 1rem))",
        }}
      >
        {children}
        {!floating && (
          <ResizeHandle
            width={width}
            resizing={resizing}
            onPointerDown={onPointerDown}
            onToggle={toggle}
          />
        )}
      </aside>
    </div>
  );
}

/** The open sidebar's right edge: drag (or arrow keys) to resize, click (or Enter) to collapse. */
function ResizeHandle({
  width,
  resizing,
  onPointerDown,
  onToggle,
}: {
  width: number;
  resizing: boolean;
  onPointerDown: (e: React.PointerEvent<HTMLButtonElement>) => void;
  onToggle: () => void;
}) {
  return (
    <Tooltip delayDuration={400}>
      <TooltipTrigger asChild>
        <button
          type="button"
          aria-label="Resize sidebar, or click to collapse"
          onPointerDown={onPointerDown}
          onKeyDown={(e) => {
            if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
              e.preventDefault();
              setShell({
                sidebarWidth: clampSidebarWidth(width + (e.key === "ArrowLeft" ? -16 : 16)),
              });
            }
          }}
          onClick={(e) => {
            // Pointer clicks are handled on release; this is the keyboard's Enter/Space.
            if (e.detail === 0) onToggle();
          }}
          className={cn(
            "group/resize absolute inset-y-0 -right-1.5 z-10 w-3 cursor-col-resize outline-none",
            resizing && "cursor-col-resize",
          )}
        >
          <span
            className={cn(
              "absolute inset-y-0 left-1/2 w-px -translate-x-1/2 bg-transparent transition-colors group-hover/resize:bg-border group-focus-visible/resize:bg-ring",
              resizing && "bg-ring",
            )}
          />
        </button>
      </TooltipTrigger>
      <TooltipContent side="right" className="flex flex-col items-start gap-0.5 text-xs">
        <span>
          <strong>Drag</strong> to resize
        </span>
        <span className="flex items-center gap-1.5">
          <strong>Click</strong> to collapse <Kbd>[</Kbd>
        </span>
      </TooltipContent>
    </Tooltip>
  );
}
