import { cn } from "@clyra/ui/lib/utils";
import { Inbox, Layers, Search, SquareKanban, UserRound } from "lucide-react";
import type { ReactNode } from "react";
import { StatusIcon, type StatusKind } from "#/shared/components/status-icon.tsx";
import { initials } from "#/shared/lib/queries.ts";
import { type Draft, useDraft } from "../store.ts";

/** A skeleton of the app that fills in as the user types, so they see what they're making. */
export function AppPreview() {
  const d = useDraft((s) => s);
  const name = `${d.firstName} ${d.lastName}`.trim();
  const key = d.teamKey || "ENG";

  return (
    <div className="absolute top-12 left-12 h-[620px] w-[760px] overflow-hidden rounded-xl border bg-background shadow-2xl shadow-primary/5">
      <div className="flex h-full">
        {/* sidebar */}
        <div className="flex w-[210px] shrink-0 flex-col gap-5 border-r bg-subtle/60 p-3">
          <Spot on={d.step === "workspace"} className="flex items-center gap-2 rounded-md p-1.5">
            <WorkspaceIcon d={d} />
            {d.workspaceName ? (
              <span className="truncate text-[13px] font-medium">{d.workspaceName}</span>
            ) : (
              <Bar className="w-24" />
            )}
          </Spot>
          <div className="flex flex-col gap-0.5 text-[13px] text-muted-foreground">
            <NavRow icon={<Inbox className="size-3.5" />} label="Inbox" />
            <NavRow icon={<UserRound className="size-3.5" />} label="My issues" />
            <NavRow icon={<Search className="size-3.5" />} label="Search" />
          </div>
          <div>
            <div className="px-1.5 pb-1 text-[11px] font-medium text-muted-foreground">
              Your teams
            </div>
            <Spot on={d.step === "team"} className="flex flex-col gap-0.5 rounded-md p-0.5">
              <div className="flex items-center gap-2 rounded-md px-1 py-1 text-[13px]">
                <span className="flex size-[18px] items-center justify-center rounded bg-primary/15 text-[9px] font-bold text-primary">
                  {key.slice(0, 2)}
                </span>
                {d.teamName ? (
                  <span className="truncate font-medium">{d.teamName}</span>
                ) : (
                  <Bar className="w-20" />
                )}
              </div>
              <div className="ml-7 flex flex-col gap-0.5 text-[12px] text-muted-foreground">
                <NavRow icon={<Layers className="size-3" />} label="Issues" active />
                <NavRow icon={<SquareKanban className="size-3" />} label="Cycles" />
              </div>
            </Spot>
          </div>
          <div className="mt-auto">
            <Spot on={d.step === "profile"} className="flex items-center gap-2 rounded-md p-1.5">
              <Face name={name} image={d.image} />
              {name ? (
                <span className="truncate text-[13px] font-medium">{name}</span>
              ) : (
                <Bar className="w-20" />
              )}
            </Spot>
          </div>
        </div>

        {/* main */}
        <div className="flex min-w-0 flex-1 flex-col">
          <div className="flex h-12 items-center gap-3 border-b px-4">
            <span className="text-[13px] font-medium">
              {d.teamName || <Bar className="w-16" />}
            </span>
            <span className="text-muted-foreground/50">›</span>
            <span className="text-[13px] text-muted-foreground">Issues</span>
            <div className="ml-4 flex items-center">
              <Spot on={d.step === "invite"} className="flex -space-x-1.5 rounded-full p-0.5">
                <Face name={name} image={d.image} ring />
                {d.invites.slice(0, 4).map((email) => (
                  <Face key={email} name={email} image={null} ring hue={hue(email)} />
                ))}
                {d.invites.length === 0 && (
                  <span className="size-5 rounded-full border border-dashed bg-background" />
                )}
              </Spot>
            </div>
          </div>
          <div className="flex flex-col">
            {(
              [
                "started",
                "started",
                "todo",
                "todo",
                "todo",
                "backlog",
                "backlog",
                "done",
              ] as StatusKind[]
            ).map((s, i) => (
              <div
                // biome-ignore lint/suspicious/noArrayIndexKey: static skeleton rows
                key={i}
                className="flex items-center gap-3 border-b border-border/50 px-4 py-2.5"
              >
                <span className="w-12 font-mono text-[11px] text-muted-foreground">
                  {key}-{8 - i}
                </span>
                <StatusIcon kind={s} />
                <Bar
                  className={cn(
                    "h-2",
                    ["w-48", "w-36", "w-56", "w-40", "w-32", "w-52", "w-44", "w-28"][i],
                  )}
                />
                <span className="ml-auto size-4 rounded-full bg-muted" />
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

function Spot({
  on,
  className,
  children,
}: {
  on: boolean;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div
      className={cn(
        "transition-all duration-300",
        on && "bg-background shadow-sm ring-2 ring-primary/35",
        className,
      )}
    >
      {children}
    </div>
  );
}

function Bar({ className }: { className?: string }) {
  return <span className={cn("block h-2.5 rounded-full bg-foreground/[0.08]", className)} />;
}

function NavRow({ icon, label, active }: { icon: ReactNode; label: string; active?: boolean }) {
  return (
    <div
      className={cn(
        "flex items-center gap-2 rounded-md px-1.5 py-1",
        active && "bg-foreground/[0.05] text-foreground",
      )}
    >
      {icon}
      {label}
    </div>
  );
}

function WorkspaceIcon({ d }: { d: Draft }) {
  if (d.logoUrl) return <img src={d.logoUrl} alt="" className="size-6 rounded-md object-cover" />;
  return (
    <span className="flex size-6 items-center justify-center rounded-md bg-foreground text-[11px] font-semibold text-background">
      {d.workspaceName ? initials(d.workspaceName).slice(0, 1) : ""}
    </span>
  );
}

function Face({
  name,
  image,
  ring,
  hue: h = 262,
}: {
  name: string;
  image: string | null;
  ring?: boolean;
  hue?: number;
}) {
  const cls = cn("size-5 shrink-0 rounded-full", ring && "ring-2 ring-background");
  if (image) return <img src={image} alt="" className={cn(cls, "object-cover")} />;
  return (
    <span
      className={cn(cls, "flex items-center justify-center text-[8px] font-semibold text-white")}
      style={{ background: name ? `oklch(0.6 0.15 ${h})` : "var(--muted)" }}
    >
      {initials(name.split("@")[0]?.replace(/[._-]+/g, " ") ?? "")}
    </span>
  );
}

function hue(s: string): number {
  let h = 0;
  for (const c of s) h = (h * 31 + c.charCodeAt(0)) % 360;
  return h;
}
