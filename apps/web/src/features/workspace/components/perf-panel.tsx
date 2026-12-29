import {
  type PerfStat,
  perfSnapshot,
  recentMedian,
  record,
  resetPerf,
  subscribePerf,
} from "@clyra/sync-client";
import { Button } from "@clyra/ui/components/button";
import { Profiler, type ReactNode, useEffect, useState, useSyncExternalStore } from "react";
import { useShortcut } from "#/shared/lib/shortcuts.ts";

/**
 * CE1 measuring (design 04 §10), development builds only: React commit times for the whole app,
 * long tasks, and the sync engine's own timings, so a slow edit can be traced to the store, the
 * engine or rendering. Ctrl+Alt+Shift+P shows the panel. Dev React is slower than production;
 * compare runs with each other, not with the targets.
 */
const ENABLED = import.meta.env.DEV;

function onRender(_id: string, phase: string, actualDuration: number) {
  record(phase === "mount" ? "react.mount" : "react.commit", actualDuration);
}

function useLongTasks(on: boolean) {
  useEffect(() => {
    if (!on || typeof PerformanceObserver === "undefined") return;
    if (!PerformanceObserver.supportedEntryTypes?.includes("longtask")) return;
    const observer = new PerformanceObserver((list) => {
      for (const e of list.getEntries()) record("longtask", e.duration);
    });
    observer.observe({ type: "longtask", buffered: false });
    return () => observer.disconnect();
  }, [on]);
}

const fmt = (n: number) => (n >= 100 ? n.toFixed(0) : n.toFixed(1));

function Row({ name, stat }: { name: string; stat: PerfStat }) {
  return (
    <tr>
      <td className="pr-3 font-mono">{name}</td>
      <td className="pr-3 text-right tabular-nums">{stat.count}</td>
      <td className="pr-3 text-right tabular-nums">{fmt(stat.last)}</td>
      <td className="pr-3 text-right tabular-nums">{fmt(recentMedian(stat))}</td>
      <td className="text-right tabular-nums">{fmt(stat.max)}</td>
    </tr>
  );
}

function Panel({ onClose }: { onClose: () => void }) {
  const stats = useSyncExternalStore(subscribePerf, perfSnapshot, perfSnapshot);
  useLongTasks(true);
  const names = [...stats.keys()].sort();
  return (
    <section
      aria-label="Performance"
      className="fixed right-3 bottom-3 z-50 w-96 rounded-lg border bg-popover p-3 text-popover-foreground text-xs shadow-lg"
    >
      <div className="mb-2 flex items-center justify-between">
        <h2 className="font-medium">Performance (ms)</h2>
        <div className="flex gap-1">
          <Button size="sm" variant="ghost" onClick={resetPerf}>
            Reset
          </Button>
          <Button size="sm" variant="ghost" onClick={onClose}>
            Close
          </Button>
        </div>
      </div>
      {names.length === 0 ? (
        <p className="text-muted-foreground">
          Nothing measured yet. Change an issue or switch views.
        </p>
      ) : (
        <table className="w-full">
          <thead className="text-muted-foreground">
            <tr>
              <th className="pr-3 text-left font-normal">step</th>
              <th className="pr-3 text-right font-normal">n</th>
              <th className="pr-3 text-right font-normal">last</th>
              <th className="pr-3 text-right font-normal">median</th>
              <th className="text-right font-normal">max</th>
            </tr>
          </thead>
          <tbody>
            {names.map((n) => {
              const stat = stats.get(n);
              return stat ? <Row key={n} name={n} stat={stat} /> : null;
            })}
          </tbody>
        </table>
      )}
    </section>
  );
}

function PerfToggle() {
  const [open, setOpen] = useState(false);
  useShortcut(
    {
      id: "dev.perf",
      keys: "ctrl+alt+shift+p",
      label: "Show performance panel",
      group: "Development",
    },
    () => setOpen((o) => !o),
  );
  return open ? <Panel onClose={() => setOpen(false)} /> : null;
}

/** Wraps the app in a React profiler and adds the panel; renders children alone in production. */
export function PerfProfiler({ children }: { children: ReactNode }) {
  if (!ENABLED) return children;
  return (
    <>
      <Profiler id="app" onRender={onRender}>
        {children}
      </Profiler>
      <PerfToggle />
    </>
  );
}
