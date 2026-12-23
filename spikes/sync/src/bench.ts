/**
 * ADR-0002 criteria 2–4 and ADR-0008 client-store measurements.
 *
 *   node --expose-gc src/bench.ts [issues=10000]
 */
import { and, createLiveQueryCollection, eq } from "@tanstack/db";
import { createSyncClient } from "./client.ts";
import { createSyncServer } from "./server.ts";
import { DATABASE_URL, resetAndSeed } from "./setup.ts";

const N = Number(process.argv[2] ?? 10_000);
const ITER = 200;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const gc = () => (globalThis as { gc?: () => void }).gc?.();
const heapMb = () => {
  gc();
  return process.memoryUsage().heapUsed / 1024 / 1024;
};
const pct = (xs: number[], p: number) => {
  const s = [...xs].sort((a, b) => a - b);
  return Number((s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))] ?? 0).toFixed(2));
};
const summary = (xs: number[]) => ({ p50: pct(xs, 50), p95: pct(xs, 95), max: pct(xs, 100) });

const seed = await resetAndSeed({ users: 2, issues: N });
const server = await createSyncServer({ databaseUrl: DATABASE_URL });
const [userA, userB] = seed.users as [string, string];
const mk = (userId: string) =>
  createSyncClient({ baseUrl: server.url, userId, workspaceId: seed.workspaceId });
const results: Record<string, unknown> = { issues: N };

// ---- 1. Bootstrap time (cold start from the network), 3 runs
{
  const runs: number[] = [];
  const raw: number[] = [];
  for (let i = 0; i < 3; i++) {
    let t = performance.now();
    const res = await fetch(`${server.url}/sync/bootstrap?workspace=${seed.workspaceId}`, {
      headers: { "x-user": userA },
    });
    const body = await res.text();
    raw.push(performance.now() - t);
    if (i === 0) results.bootstrapBytes = body.length;
    t = performance.now();
    const c = mk(userA);
    await c.issues.preload();
    runs.push(performance.now() - t);
    await c.close();
  }
  results.bootstrapHttpOnlyMs = summary(raw).p50;
  results.bootstrapIntoTanstackDbMs = summary(runs).p50;
}

// ---- 2. Memory for N issues in one client
const heapBefore = heapMb();
const a = mk(userA);
const b = mk(userB);
await Promise.all([a.issues.preload(), b.issues.preload()]);
results.heapPerClientMb = Number(((heapMb() - heapBefore) / 2).toFixed(1));

// ---- 3. Mutation round trip (local ack incl. own delta) and remote delivery
{
  const keys = [...a.issues.keys()] as string[];
  const rtt: number[] = [];
  const remote: number[] = [];
  let expectKey = "";
  let sentAt = 0;
  let gotRemote: (() => void) | null = null;
  const sub = b.issues.subscribeChanges((changes) => {
    if (changes.some((ch) => ch.key === expectKey)) {
      remote.push(performance.now() - sentAt);
      gotRemote?.();
    }
  });
  for (let i = 0; i < ITER; i++) {
    expectKey = keys[i % keys.length] as string;
    const remoteDone = new Promise<void>((r) => {
      gotRemote = r;
    });
    sentAt = performance.now();
    const tx = a.issues.update(expectKey, (d) => {
      d.title = `bench ${i}`;
    });
    await tx.when("settled");
    rtt.push(performance.now() - sentAt);
    await Promise.race([remoteDone, sleep(2000)]);
  }
  sub.unsubscribe();
  results.mutationRoundTripMs = summary(rtt);
  results.remoteDeliveryMs = summary(remote);
}

// ---- 4. Live query over N issues: initial build and per-change update time
{
  let t = performance.now();
  const view = createLiveQueryCollection((q) =>
    q
      .from({ issue: a.issues })
      .where(({ issue }) => and(eq(issue.team_id, seed.teamA), eq(issue.status, "in_progress")))
      .orderBy(({ issue }) => issue.priority, "desc"),
  );
  await view.preload();
  results.liveQueryInitialBuildMs = Number((performance.now() - t).toFixed(2));
  results.liveQueryRows = view.size;

  const keys = ([...a.issues.values()] as { id: string; team_id: string }[])
    .filter((i) => i.team_id === seed.teamA)
    .map((i) => i.id);
  const upd: number[] = [];
  let resolve: (() => void) | null = null;
  let fired = 0;
  // includeInitialState, as UI hooks do: without it a subscription only hears deletes for rows it was sent.
  const sub = view.subscribeChanges(
    () => {
      fired++;
      resolve?.();
    },
    { includeInitialState: true },
  );
  fired = 0;
  for (let i = 0; i < ITER; i++) {
    const key = keys[i] as string;
    const changed = new Promise<void>((r) => {
      resolve = r;
    });
    t = performance.now();
    const tx = a.issues.update(key, (d) => {
      d.status = d.status === "in_progress" ? "todo" : "in_progress";
    });
    await Promise.race([changed, sleep(1000)]);
    upd.push(performance.now() - t);
    await tx.when("settled");
  }
  sub.unsubscribe();
  results.liveQueryUpdatePerChangeMs = summary(upd);
  results.liveQueryCallbacks = fired;
  await view.cleanup();
}

// ---- 5. Revocation: B loses team B → B's team-B issues disappear, and no more team-B deltas
{
  const before = ([...b.issues.values()] as { team_id: string }[]).filter(
    (i) => i.team_id === seed.teamB,
  ).length;
  const t = performance.now();
  await fetch(`${server.url}/spike/revoke`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ userId: userB, teamId: seed.teamB, workspaceId: seed.workspaceId }),
  });
  const deadline = Date.now() + 5000;
  const count = () =>
    ([...b.issues.values()] as { team_id: string }[]).filter((i) => i.team_id === seed.teamB)
      .length;
  while (count() > 0 && Date.now() < deadline) await sleep(5);
  const removedMs = performance.now() - t;

  // A edits a team-B issue; B must not receive it.
  const teamBKey = ([...a.issues.values()] as { id: string; team_id: string }[]).find(
    (i) => i.team_id === seed.teamB,
  )?.id as string;
  let leaked = false;
  const sub = b.issues.subscribeChanges((ch) => {
    if (ch.some((c) => c.key === teamBKey)) leaked = true;
  });
  await a.issues
    .update(teamBKey, (d) => {
      d.title = "secret";
    })
    .when("settled");
  await sleep(300);
  sub.unsubscribe();
  results.revocation = {
    teamBIssuesBefore: before,
    teamBIssuesAfter: count(),
    removedWithinMs: Math.round(removedMs),
    leakedAfterRevoke: leaked,
  };
}

console.log(JSON.stringify(results, null, 2));
await Promise.all([a.close(), b.close()]);
await server.close();
process.exit(0);
