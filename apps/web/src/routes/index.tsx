import { queryOptions, useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";

const healthQuery = queryOptions({
  queryKey: ["health"],
  queryFn: async () => {
    const res = await fetch("/healthz");
    if (!res.ok) throw new Error(`health check failed: ${res.status}`);
    return (await res.json()) as { status: string; version: string };
  },
  retry: false,
});

export const Route = createFileRoute("/")({
  // SPA mode: this route renders only in the browser.
  ssr: false,
  component: HomePage,
});

function HomePage() {
  const health = useQuery(healthQuery);

  return (
    <main className="flex h-full items-center justify-center">
      <div className="w-80 rounded-lg border border-line bg-panel p-6">
        <h1 className="text-lg font-semibold">Clyra</h1>
        <p className="mt-1 text-ink-muted">Development build</p>
        <p className="mt-4">
          Server:{" "}
          {health.isError ? (
            <span className="text-red-400">unreachable</span>
          ) : health.data ? (
            <span className="text-emerald-400">
              {health.data.status} ({health.data.version})
            </span>
          ) : (
            <span className="text-ink-muted">checking…</span>
          )}
        </p>
      </div>
    </main>
  );
}
