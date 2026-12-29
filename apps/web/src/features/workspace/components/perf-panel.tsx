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
import { copyText } from "#/shared/lib/clipboard.ts";
import { useShortcut } from "#/shared/lib/shortcuts.ts";

/**
 * CE1 measuring (design 04 §10): React commit times for the whole app, long tasks, and the sync
 * engine's own timings, so a slow edit can be traced to the store, the engine or rendering.
 * Ctrl+Alt+Shift+P shows the panel. Dev React is slower than production; compare runs with each
 * other, not with the targets.
 *
 * Production builds have it too once switched on in the browser console, then reloaded:
 *   localStorage.setItem("clyra.perf", "1")
 * There React reports no commit times (only development and profiling builds do), but long tasks
 * and the engine's timings are the real numbers.
 */
const ENABLED =
  import.meta.env.DEV ||
  (typeof localStorage !== "undefined" && localStorage.getItem("clyra.perf") === "1");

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

// Under this worst case a step is noise; it stays hidden unless "Show all" is on.
const NOISE_MS = 0.5;

function asText(names: string[], stats: ReadonlyMap<string, PerfStat>) {
  const lines = names.flatMap((n) => {
    const s = stats.get(n);
    return s
      ? [
          `${n}\tn=${s.count}\tlast=${fmt(s.last)}\tmedian=${fmt(recentMedian(s))}\tmax=${fmt(s.max)}\ttotal=${fmt(s.total)}`,
        ]
      : [];
  });
  return `Performance (ms)\n${lines.join("\n")}`;
}

function Row({ name, stat }: { name: string; stat: PerfStat }) {
  return (
    <tr>
      <td className="max-w-0 truncate pr-3 font-mono" title={name}>
        {name}
      </td>
      <td className="pr-3 text-right tabular-nums">{stat.count}</td>
      <td className="pr-3 text-right tabular-nums">{fmt(stat.last)}</td>
      <td className="pr-3 text-right tabular-nums">{fmt(recentMedian(stat))}</td>
      <td className="pr-3 text-right tabular-nums">{fmt(stat.max)}</td>
      <td className="text-right tabular-nums">{fmt(stat.total)}</td>
    </tr>
  );
}

function Panel({ onClose }: { onClose: () => void }) {
  const stats = useSyncExternalStore(subscribePerf, perfSnapshot, perfSnapshot);
  useLongTasks(true);
  const [all, setAll] = useState(false);
  const names = [...stats.keys()].sort();
  const shown = all ? names : names.filter((n) => (stats.get(n)?.max ?? 0) >= NOISE_MS);
  const hidden = names.length - shown.length;
  return (
    <section
      aria-label="Performance"
      className="fixed right-3 bottom-3 z-50 flex max-h-[70vh] w-[34rem] max-w-[calc(100vw-1.5rem)] flex-col rounded-lg border bg-popover p-3 text-popover-foreground text-xs shadow-lg"
    >
      <div className="mb-2 flex items-center justify-between">
        <h2 className="font-medium">Performance (ms)</h2>
        <div className="flex gap-1">
          <Button size="sm" variant="ghost" onClick={() => void copyText(asText(names, stats))}>
            Copy
          </Button>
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
        <div className="min-h-0 overflow-auto">
          <table className="w-full table-fixed">
            <colgroup>
              <col />
              <col className="w-12" />
              <col className="w-14" />
              <col className="w-16" />
              <col className="w-14" />
              <col className="w-16" />
            </colgroup>
            <thead className="text-muted-foreground">
              <tr>
                <th className="pr-3 text-left font-normal">step</th>
                <th className="pr-3 text-right font-normal">n</th>
                <th className="pr-3 text-right font-normal">last</th>
                <th className="pr-3 text-right font-normal">median</th>
                <th className="pr-3 text-right font-normal">max</th>
                <th className="text-right font-normal">total</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((n) => {
                const stat = stats.get(n);
                return stat ? <Row key={n} name={n} stat={stat} /> : null;
              })}
            </tbody>
          </table>
          {(hidden > 0 || all) && (
            <Button size="sm" variant="ghost" className="mt-1" onClick={() => setAll((a) => !a)}>
              {all ? "Hide steps under 0.5 ms" : `Show all (${hidden} under 0.5 ms hidden)`}
            </Button>
          )}
        </div>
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
