import { useEffect, useState } from "react";

type Health = { status: string; version: string } | null;

export function HomePage() {
  const [health, setHealth] = useState<Health>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    fetch("/healthz")
      .then((r) => r.json() as Promise<Health>)
      .then(setHealth)
      .catch(() => setError(true));
  }, []);

  return (
    <main className="flex h-full items-center justify-center">
      <div className="w-80 rounded-lg border border-line bg-panel p-6">
        <h1 className="text-lg font-semibold">Clyra</h1>
        <p className="mt-1 text-ink-muted">Development build</p>
        <p className="mt-4">
          Server:{" "}
          {error ? (
            <span className="text-red-400">unreachable</span>
          ) : health ? (
            <span className="text-emerald-400">
              {health.status} ({health.version})
            </span>
          ) : (
            <span className="text-ink-muted">checking…</span>
          )}
        </p>
      </div>
    </main>
  );
}
