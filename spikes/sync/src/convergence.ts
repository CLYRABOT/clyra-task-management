/**
 * ADR-0002 criterion 1: N clients × M random ops with random disconnects must converge
 * to exactly the server's state.
 *
 *   node src/convergence.ts [clients=3] [opsPerClient=1000]
 */
import { newId } from "@clyra/domain";
import { createSyncClient, type Issue } from "./client.ts";
import { createSyncServer } from "./server.ts";
import { DATABASE_URL, dbIssues, resetAndSeed, workspaceHead } from "./setup.ts";

const CLIENTS = Number(process.argv[2] ?? 3);
const OPS = Number(process.argv[3] ?? 1000);
const STATUSES = ["backlog", "todo", "in_progress", "done", "canceled"];

const pick = <T>(xs: T[]): T => xs[Math.floor(Math.random() * xs.length)] as T;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const seed = await resetAndSeed({ users: CLIENTS, issues: 200 });
const server = await createSyncServer({ databaseUrl: DATABASE_URL });
const clients = seed.users.map((userId) =>
  createSyncClient({ baseUrl: server.url, userId, workspaceId: seed.workspaceId }),
);
await Promise.all(clients.map((c) => c.issues.preload()));
console.log(`ready: ${CLIENTS} clients, ${clients[0]?.issues.size} issues each`);

const settled: Promise<unknown>[] = [];
let rejected = 0;
const reasons: Record<string, number> = {};
let localErrors = 0;
const t0 = performance.now();

await Promise.all(
  clients.map(async (c, ci) => {
    for (let i = 0; i < OPS; i++) {
      // Random network drops: ~1 in 150 ops, offline for 20–300 ms while still editing.
      if (Math.random() < 1 / 150) {
        c.goOffline();
        setTimeout(() => c.goOnline(), 20 + Math.random() * 280);
      }
      const keys = [...c.issues.keys()] as string[];
      const r = Math.random();
      try {
        let tx: { when(state: "settled"): Promise<unknown> };
        if (r < 0.1 || keys.length === 0) {
          tx = c.issues.insert({
            id: newId(),
            team_id: Math.random() < 0.5 ? seed.teamA : seed.teamB,
            title: `c${ci} new ${i}`,
            status: "todo",
            priority: 0,
            assignee: null,
            sort_order: String(Math.random()),
          } satisfies Issue);
        } else if (r < 0.13) {
          tx = c.issues.delete(pick(keys));
        } else {
          const field = Math.random();
          tx = c.issues.update(pick(keys), (d) => {
            if (field < 0.4) d.status = pick(STATUSES);
            else if (field < 0.7) d.priority = Math.floor(Math.random() * 5);
            else if (field < 0.9) d.title = `c${ci} edit ${i}`;
            else d.assignee = pick([null, "u1", "u2", "u3"]);
          });
        }
        settled.push(
          tx.when("settled").catch((e: Error) => {
            rejected++;
            const k = e.message.slice(0, 40);
            reasons[k] = (reasons[k] ?? 0) + 1;
          }),
        );
      } catch {
        localErrors++; // e.g. updating a key that was deleted between keys() and update()
      }
      if (i % 20 === 0) await sleep(Math.random() * 5); // interleave clients
    }
  }),
);
const tOps = performance.now() - t0;

await Promise.all(settled);
// Make sure every client is online and caught up to the server head.
for (const c of clients) c.goOnline();
const head = await workspaceHead();
const deadline = Date.now() + 15_000;
while (clients.some((c) => c.cursor < head || c.pending > 0) && Date.now() < deadline)
  await sleep(50);
const tTotal = performance.now() - t0;

// Compare every client's synced state with Postgres.
const truth = await dbIssues();
let mismatches = 0;
for (const [ci, c] of clients.entries()) {
  const local = new Map([...c.issues.entries()].map(([k, v]) => [String(k), v]));
  if (local.size !== truth.size) {
    console.log(`client ${ci}: size ${local.size} vs server ${truth.size}`);
    mismatches++;
  }
  for (const [id, row] of truth) {
    const l = local.get(id) as Record<string, unknown> | undefined;
    const fields = ["team_id", "title", "status", "priority", "assignee", "sort_order"];
    if (!l || fields.some((f) => l[f] !== row[f])) {
      if (mismatches < 10)
        console.log(`client ${ci}: mismatch on ${id}`, { local: l, server: row });
      mismatches++;
    }
  }
}

console.log(
  JSON.stringify(
    {
      clients: CLIENTS,
      opsPerClient: OPS,
      serverHead: head,
      issuesAtEnd: truth.size,
      rejectedByServer: rejected,
      rejectReasons: reasons,
      localErrors,
      opsPhaseMs: Math.round(tOps),
      totalMs: Math.round(tTotal),
      mismatches,
      converged: mismatches === 0,
    },
    null,
    2,
  ),
);

await Promise.all(clients.map((c) => c.close()));
await server.close();
process.exit(mismatches === 0 ? 0 : 1);
