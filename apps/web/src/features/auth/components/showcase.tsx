import { cn } from "@clyra/ui/lib/utils";
import { CircleDashed, Command, Gauge, ListTodo, RefreshCw, Server, Terminal } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { PriorityIcon, StatusIcon, type StatusKind } from "#/shared/components/status-icon.tsx";

type Slide = {
  key: string;
  label: string;
  icon: typeof ListTodo;
  title: string;
  body: string;
  visual: ReactNode;
};

const SLIDES: Slide[] = [
  {
    key: "issues",
    label: "Issues",
    icon: ListTodo,
    title: "Issues at the speed of thought",
    body: "Everything loads locally and syncs in real time. No spinners, ever.",
    visual: <IssuesVisual />,
  },
  {
    key: "cycles",
    label: "Cycles",
    icon: Gauge,
    title: "Cycles that keep momentum",
    body: "Plan two weeks at a time. Unfinished work rolls over on its own.",
    visual: <CycleVisual />,
  },
  {
    key: "selfhost",
    label: "Self-host",
    icon: Server,
    title: "Your server, your data",
    body: "One command to install. Postgres is the only dependency.",
    visual: <SelfHostVisual />,
  },
];

/** Right-hand product showcase on the sign-in screens. Auto-advances; pauses on hover. */
export function Showcase() {
  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);

  useEffect(() => {
    if (paused) return;
    const t = setInterval(() => setIndex((i) => (i + 1) % SLIDES.length), 6000);
    return () => clearInterval(t);
  }, [paused]);

  const slide = SLIDES[index] as Slide;
  const Icon = slide.icon;

  return (
    <section
      aria-label="Product tour"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      className="relative flex h-full flex-col overflow-hidden rounded-2xl border bg-subtle"
    >
      {/* grid + glow backdrop */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 opacity-60 [background-image:linear-gradient(to_right,var(--border)_1px,transparent_1px),linear-gradient(to_bottom,var(--border)_1px,transparent_1px)] [background-size:40px_40px] [mask-image:radial-gradient(ellipse_at_center,black_20%,transparent_70%)]"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute top-1/2 left-1/2 size-[560px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-primary/15 blur-3xl"
      />

      <header className="relative px-10 pt-10">
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <span className="flex size-6 items-center justify-center rounded-md bg-primary/10 text-primary">
            <Icon className="size-3.5" />
          </span>
          <span className="tabular-nums">
            {String(index + 1).padStart(2, "0")} / {String(SLIDES.length).padStart(2, "0")}
          </span>
        </div>
        <h2
          key={`${slide.key}-t`}
          className="mt-4 text-xl font-medium tracking-tight animate-in fade-in slide-in-from-bottom-1 duration-500"
        >
          {slide.title}
        </h2>
        <p
          key={`${slide.key}-b`}
          className="mt-2 text-sm text-muted-foreground animate-in fade-in duration-700"
        >
          {slide.body}
        </p>
      </header>

      <div className="relative flex flex-1 items-center justify-center px-10">
        <div
          key={slide.key}
          className="w-full max-w-[560px] animate-in fade-in zoom-in-95 duration-500"
        >
          {slide.visual}
        </div>
      </div>

      <nav aria-label="Tour slides" className="relative flex justify-center pb-8">
        <div className="flex items-center gap-1 rounded-full border bg-background/80 p-1 shadow-sm backdrop-blur">
          {SLIDES.map((s, i) => {
            const SIcon = s.icon;
            const active = i === index;
            return (
              <button
                key={s.key}
                type="button"
                onClick={() => setIndex(i)}
                aria-current={active}
                aria-label={s.label}
                className={cn(
                  "flex h-8 items-center gap-1.5 rounded-full px-3 text-xs text-muted-foreground transition-colors hover:text-foreground",
                  active && "bg-background text-foreground shadow-sm ring-1 ring-border",
                )}
              >
                <SIcon className="size-3.5" />
                {active && <span>{s.label}</span>}
              </button>
            );
          })}
        </div>
      </nav>
    </section>
  );
}

const ISSUES: {
  id: string;
  title: string;
  status: StatusKind;
  priority: 0 | 1 | 2 | 3 | 4;
  who: string;
  hue: number;
}[] = [
  {
    id: "ENG-142",
    title: "Offline queue survives reloads",
    status: "started",
    priority: 1,
    who: "AL",
    hue: 220,
  },
  {
    id: "ENG-139",
    title: "Command palette: fuzzy match labels",
    status: "review",
    priority: 2,
    who: "GH",
    hue: 160,
  },
  {
    id: "ENG-131",
    title: "Bootstrap under 100 ms for 10k issues",
    status: "done",
    priority: 2,
    who: "AL",
    hue: 220,
  },
  {
    id: "ENG-128",
    title: "Keyboard shortcuts cheat sheet",
    status: "todo",
    priority: 3,
    who: "KJ",
    hue: 20,
  },
  {
    id: "ENG-117",
    title: "Import from Linear and Jira",
    status: "backlog",
    priority: 4,
    who: "MR",
    hue: 280,
  },
];

function Avatar({ initials, hue }: { initials: string; hue: number }) {
  return (
    <span
      className="flex size-5 items-center justify-center rounded-full text-[9px] font-semibold text-white"
      style={{ background: `oklch(0.62 0.14 ${hue})` }}
    >
      {initials}
    </span>
  );
}

function IssuesVisual() {
  return (
    <div className="relative">
      <div className="absolute -top-5 right-6 z-10 flex items-center gap-2 rounded-full border bg-background px-3 py-1.5 text-xs shadow-md">
        <Command className="size-3.5 text-muted-foreground" />
        <span className="text-muted-foreground">Change status</span>
        <span className="text-muted-foreground/60">→</span>
        <StatusIcon kind="started" />
        <span>In Progress</span>
        <kbd className="ml-1 rounded border bg-muted px-1 font-mono text-[10px] text-muted-foreground">
          S
        </kbd>
      </div>
      <div className="overflow-hidden rounded-xl border bg-background shadow-xl shadow-primary/5">
        <div className="flex items-center justify-between border-b px-4 py-2.5 text-xs text-muted-foreground">
          <span className="font-medium text-foreground">Active issues</span>
          <span className="tabular-nums">5</span>
        </div>
        {ISSUES.map((i, n) => (
          <div
            key={i.id}
            className={cn(
              "flex items-center gap-3 px-4 py-2.5 text-[13px]",
              n === 0 && "bg-primary/5",
              n > 0 && "border-t border-border/60",
            )}
          >
            <PriorityIcon level={i.priority} />
            <span className="w-14 font-mono text-[11px] text-muted-foreground">{i.id}</span>
            <StatusIcon kind={i.status} />
            <span className="flex-1 truncate">{i.title}</span>
            <Avatar initials={i.who} hue={i.hue} />
          </div>
        ))}
      </div>
    </div>
  );
}

function CycleVisual() {
  const bars = [3, 5, 4, 7, 6, 9, 8, 11, 12, 14, 15, 17, 19, 23];
  return (
    <div className="rounded-xl border bg-background p-5 shadow-xl shadow-primary/5">
      <div className="flex items-center justify-between">
        <div>
          <div className="text-[13px] font-medium">Cycle 24</div>
          <div className="text-xs text-muted-foreground">Dec 16 – Dec 29 · 4 days left</div>
        </div>
        <span className="rounded-full bg-success/10 px-2 py-0.5 text-xs font-medium text-success">
          On track
        </span>
      </div>
      <div className="mt-5 flex h-28 items-end gap-1.5">
        {bars.map((h, i) => (
          <div
            // biome-ignore lint/suspicious/noArrayIndexKey: static decorative chart
            key={i}
            className={cn("flex-1 rounded-t-sm", i < 10 ? "bg-primary/80" : "bg-primary/20")}
            style={{ height: `${(h / 23) * 100}%` }}
          />
        ))}
      </div>
      <div className="mt-4 h-1.5 overflow-hidden rounded-full bg-muted">
        <div className="h-full w-[68%] rounded-full bg-primary" />
      </div>
      <div className="mt-4 grid grid-cols-3 gap-3 text-xs">
        {[
          ["Scope", "34"],
          ["Started", "9"],
          ["Completed", "23 · 68%"],
        ].map(([k, v]) => (
          <div key={k} className="rounded-lg bg-subtle px-3 py-2">
            <div className="text-muted-foreground">{k}</div>
            <div className="mt-0.5 font-medium tabular-nums">{v}</div>
          </div>
        ))}
      </div>
    </div>
  );
}

function SelfHostVisual() {
  return (
    <div className="overflow-hidden rounded-xl border bg-[#0d0e10] font-mono text-[12px] text-zinc-300 shadow-xl shadow-primary/10">
      <div className="flex items-center gap-1.5 border-b border-white/10 px-4 py-2.5">
        <span className="size-2.5 rounded-full bg-white/15" />
        <span className="size-2.5 rounded-full bg-white/15" />
        <span className="size-2.5 rounded-full bg-white/15" />
        <span className="ml-2 flex items-center gap-1.5 text-[11px] text-zinc-500">
          <Terminal className="size-3" /> ops@acme
        </span>
      </div>
      <div className="space-y-1.5 px-4 py-4 leading-relaxed">
        <div>
          <span className="text-zinc-500">$</span> curl -fsSL get.clyra.dev | sh
        </div>
        <div className="text-zinc-500">→ Pulling clyra:latest, postgres:17</div>
        <div className="text-zinc-500">→ Running migrations</div>
        <div className="flex items-center gap-2 text-zinc-500">
          <RefreshCw className="size-3" /> Starting 2 containers
        </div>
        <div className="text-emerald-400">✓ Clyra is running at https://clyra.acme.internal</div>
      </div>
      <div className="flex flex-wrap gap-2 border-t border-white/10 px-4 py-3 font-sans text-[11px] text-zinc-400">
        {["Postgres only", "Works offline", "Your SSO", "AGPL core"].map((t) => (
          <span key={t} className="flex items-center gap-1 rounded-full bg-white/5 px-2 py-1">
            <CircleDashed className="size-3" /> {t}
          </span>
        ))}
      </div>
    </div>
  );
}
