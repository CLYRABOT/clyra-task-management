/** Sidebar building blocks shared by the workspace nav and features that add to it (favorites). */
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@clyra/ui/components/collapsible";
import { cn } from "@clyra/ui/lib/utils";
import { Link, type LinkProps } from "@tanstack/react-router";
import { ChevronRight } from "lucide-react";
import { type ReactNode, useState } from "react";
import { setShell } from "#/shared/lib/shell-store.ts";

// Every row is medium weight, so the active row stands out by background and colour alone and
// labels don't shift width when they become active. No colour transition: hover reacts instantly.
// Hover is a lighter tint than active so the two can be told apart; an active link (TanStack sets
// data-status) keeps its full tint while hovered. The ring is inset because the scrolling nav
// clips anything drawn outside a row.
export const navItemClass =
  "group/nav flex h-7 min-w-0 select-none items-center gap-2 rounded-lg pr-[9px] pl-2 text-[13px] font-medium whitespace-nowrap text-muted-foreground outline-none hover:bg-sidebar-accent/60 hover:text-sidebar-foreground data-[status=active]:hover:bg-sidebar-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset";
// `hover:` here wins over the lighter hover when merged with cn() (rows marked active by hand).
export const activeClass = "bg-sidebar-accent text-sidebar-foreground hover:bg-sidebar-accent";

export function NavLink({
  icon,
  label,
  detail,
  count,
  badge,
  className,
  children,
  ...link
}: Omit<LinkProps, "children"> & {
  icon: ReactNode;
  label: string;
  /** Muted text after the label (e.g. the team of a favorited view). */
  detail?: string;
  count?: number;
  /** Highlighted count (unread). */
  badge?: number;
  className?: string;
  /** Extra controls at the end of the row (e.g. a remove button). */
  children?: ReactNode;
}) {
  return (
    <Link
      {...link}
      className={cn(navItemClass, className)}
      activeProps={{ className: activeClass }}
      activeOptions={{ includeSearch: false }}
      onClick={() => setShell({ mobileNavOpen: false })}
    >
      {icon}
      <span className="truncate">{label}</span>
      {detail && <span className="truncate text-muted-foreground">{detail}</span>}
      {badge ? (
        <span className="ml-auto flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[10px] font-semibold text-primary-foreground tabular-nums">
          {badge}
          <span className="sr-only"> unread</span>
        </span>
      ) : count !== undefined ? (
        <span className="ml-auto text-[12px] text-muted-foreground tabular-nums">{count}</span>
      ) : null}
      {children}
    </Link>
  );
}

export function Section({
  title,
  children,
  action,
}: {
  title: string;
  children: ReactNode;
  action?: ReactNode;
}) {
  const [open, setOpen] = useState(true);
  return (
    <Collapsible open={open} onOpenChange={setOpen}>
      <div className="group/section flex h-7 items-center pr-1">
        <CollapsibleTrigger className="flex h-6 flex-1 items-center gap-1 rounded-md px-2 text-[12px] font-medium text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50">
          {title}
          <ChevronRight
            className={cn("size-3 transition-transform", open && "rotate-90")}
            aria-hidden="true"
          />
        </CollapsibleTrigger>
        {action}
      </div>
      <CollapsibleContent className="flex flex-col gap-px">{children}</CollapsibleContent>
    </Collapsible>
  );
}
