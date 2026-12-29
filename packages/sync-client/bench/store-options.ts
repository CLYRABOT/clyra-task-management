/**
 * CE1 store benchmark (design 03 §12, plan 08). Compares, on one seeded workspace:
 *
 *   today   the replica feeds TanStack DB collections, and every change copies the whole issue
 *           array into one store that every list selector re-filters (apps/web data/sync.ts mirror)
 *   A       TanStack DB live queries, one per open list, with an index on teamId
 *   B       a plain Map pool with a teamId index and per-row / per-list subscriptions
 *
 *   node bench/store-options.ts [--issues 20000] [--teams 5] [--selectors 40] [--runs 50]
 *
 * Node, no DOM: it measures the store's work, not React's. Numbers are medians in ms.
 */
import type { BootstrapLine } from "@clyra/domain";
import {
  and,
  BasicIndex,
  createCollection,
  createLiveQueryCollection,
  createTransaction,
  eq,
  inArray,
} from "@tanstack/db";
import { Replica, type Row } from "../src/index.ts";

type Writer = Parameters<Replica["attach"]>[1];
// Runs in Node; the package itself is typed for the browser only.
declare const process: { argv: string[] };

const args = process.argv.slice(2);
const num = (name: string, fallback: number) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? Number(args[i + 1]) : fallback;
};
const ISSUES = num("issues", 20_000);
const TEAMS = num("teams", 5);
const SELECTORS = num("selectors", 40);
const RUNS = num("runs", 50);

const tick = () => new Promise<void>((r) => setTimeout(r, 0));
const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)] ?? Number.NaN;
};
const ms = (n: number) => Number(n.toFixed(2));

// ---- fixture: issues spread over teams and states, as a bootstrap would send them
const teamIds = Array.from({ length: TEAMS }, (_, i) => `team-${i}`);
const stateIds = teamIds.flatMap((t) =>
  ["backlog", "todo", "started", "done"].map((s) => `${t}:${s}`),
);
const issueRows: Row[] = Array.from({ length: ISSUES }, (_, i) => {
  const teamId = teamIds[i % TEAMS] as string;
  return {
    id: `issue-${i}`,
    workspaceId: "ws",
    teamId,
    stateId: `${teamId}:${["backlog", "todo", "started", "done"][i % 4]}`,
    title: `Issue ${i}`,
    priority: i % 5,
    assigneeId: i % 7 === 0 ? null : `user-${i % 30}`,
    sortOrder: i,
    updatedAt: new Date(2026, 0, 1, 0, 0, i).toISOString(),
  };
});
const bootstrap: BootstrapLine[] = issueRows.map((d) => ({ m: "issue", d }));
const openStates = new Set(stateIds.filter((s) => !s.endsWith(":done")));
// The list a user looks at: one team's open issues.
const listTeam = teamIds[0] as string;
const rowInList = issueRows.find((r) => r.teamId === listTeam && openStates.has(String(r.stateId)));
if (!rowInList) throw new Error("fixture has no open issue in the list team");

function issueCollection(replica: Replica, autoIndex: "off" | "eager") {
  const collection = createCollection<Row, string>({
    id: `bench-${Math.random()}`,
    getKey: (r) => r.id,
    startSync: true,
    gcTime: 0,
    autoIndex,
    ...(autoIndex === "eager" ? { defaultIndexType: BasicIndex } : {}),
    sync: {
      sync: (params) => {
        const writer: Writer = {
          begin: params.begin,
          write: params.write as Writer["write"],
          commit: params.commit,
          markReady: params.markReady,
        };
        replica.attach("issue", writer);
        return () => replica.detach("issue", writer);
      },
    },
  });
  return collection;
}

let syncId = 0;
const delta = (row: Row, title: string) => [
  {
    syncId: ++syncId,
    model: "issue" as const,
    modelId: row.id,
    action: "U" as const,
    groups: [`team:${row.teamId}`],
    data: { title },
    clientTxId: null,
  },
];

type Result = {
  option: string;
  load: number;
  firstList: number;
  delta: number;
  optimistic: number;
};
const results: Result[] = [];

// ---- today: whole-array mirror plus selectors that re-filter it
async function today(): Promise<Result> {
  const replica = new Replica();
  const t0 = performance.now();
  replica.loadSnapshot(bootstrap);
  const collection = issueCollection(replica, "off");
  await collection.toArrayWhenReady();

  type State = { issues: Row[] };
  let state: State = { issues: [] };
  const listeners = new Set<() => void>();
  const setState = (fn: (s: State) => State) => {
    state = fn(state);
    for (const l of listeners) l();
  };
  let flushed: (() => void) | null = null;
  let scheduled = false;
  collection.subscribeChanges(
    () => {
      if (scheduled) return;
      scheduled = true;
      queueMicrotask(() => {
        scheduled = false;
        const rows = collection.toArray;
        setState((s) => ({
          ...s,
          issues: [...s.issues.filter((r) => r.workspaceId !== "ws"), ...rows],
        }));
        flushed?.();
      });
    },
    { includeInitialState: true },
  );
  await tick();
  const load = performance.now() - t0;

  // Each mounted hook runs its selector on every store change, as useStore does. Most filter the
  // issue array (lists, counts, badges, pickers); here every one is a team's open-issue list.
  let lastList: Row[] = [];
  const f0 = performance.now();
  for (let i = 0; i < SELECTORS; i++) {
    const team = teamIds[i % TEAMS];
    const select = () =>
      state.issues.filter((r) => r.teamId === team && openStates.has(String(r.stateId)));
    const first = select();
    if (i === 0) lastList = first;
    listeners.add(() => {
      const next = select();
      if (i === 0) lastList = next;
    });
  }
  const firstList = (performance.now() - f0) / SELECTORS;

  const deltas: number[] = [];
  for (let r = 0; r < RUNS; r++) {
    const done = new Promise<void>((res) => {
      flushed = res;
    });
    const s = performance.now();
    replica.apply(delta(rowInList as Row, `today ${r}`));
    await done;
    deltas.push(performance.now() - s);
  }
  if (!lastList.some((x) => x.title === `today ${RUNS - 1}`)) throw new Error("today: list stale");

  const optimistic: number[] = [];
  for (let r = 0; r < RUNS; r++) {
    const done = new Promise<void>((res) => {
      flushed = res;
    });
    const s = performance.now();
    const tx = createTransaction({ mutationFn: () => new Promise(() => {}) });
    tx.mutate(() =>
      collection.update(String(rowInList?.id), (d) => {
        d.title = `opt ${r}`;
      }),
    );
    await done;
    optimistic.push(performance.now() - s);
  }
  return {
    option: "today (mirror)",
    load,
    firstList,
    delta: median(deltas),
    optimistic: median(optimistic),
  };
}

// ---- option A: TanStack DB live queries with an index
async function optionA(): Promise<Result> {
  const replica = new Replica();
  const t0 = performance.now();
  replica.loadSnapshot(bootstrap);
  const collection = issueCollection(replica, "eager");
  await collection.toArrayWhenReady();
  const load = performance.now() - t0;

  const f0 = performance.now();
  // One live query per open list. A screen shows a few at once; SELECTORS / TEAMS is generous.
  const lists = teamIds.map((team) =>
    createLiveQueryCollection({
      startSync: true,
      query: (q) =>
        q
          .from({ issue: collection })
          .where(({ issue }) =>
            and(eq(issue.teamId, team), inArray(issue.stateId, [...openStates])),
          ),
    }),
  );
  await Promise.all(lists.map((l) => l.toArrayWhenReady()));
  const firstList = (performance.now() - f0) / lists.length;
  const list = lists[0];
  if (!list) throw new Error("no list");

  let changed: (() => void) | null = null;
  list.subscribeChanges(() => changed?.());

  const deltas: number[] = [];
  for (let r = 0; r < RUNS; r++) {
    const done = new Promise<void>((res) => {
      changed = res;
    });
    const s = performance.now();
    replica.apply(delta(rowInList as Row, `A ${r}`));
    await done;
    deltas.push(performance.now() - s);
  }
  if (!list.toArray.some((x) => x.title === `A ${RUNS - 1}`)) throw new Error("A: list stale");

  const optimistic: number[] = [];
  for (let r = 0; r < RUNS; r++) {
    const done = new Promise<void>((res) => {
      changed = res;
    });
    const s = performance.now();
    const tx = createTransaction({ mutationFn: () => new Promise(() => {}) });
    tx.mutate(() =>
      collection.update(String(rowInList?.id), (d) => {
        d.title = `optA ${r}`;
      }),
    );
    await done;
    optimistic.push(performance.now() - s);
  }
  return {
    option: "A (live queries)",
    load,
    firstList,
    delta: median(deltas),
    optimistic: median(optimistic),
  };
}

// ---- option B: a plain pool with an index and per-row / per-list subscriptions
async function optionB(): Promise<Result> {
  const t0 = performance.now();
  const rows = new Map<string, Row>();
  const byTeam = new Map<string, Set<string>>();
  const rowListeners = new Map<string, Set<() => void>>();
  const teamListeners = new Map<string, Set<() => void>>();
  const put = (row: Row) => {
    const prev = rows.get(row.id);
    rows.set(row.id, row);
    const team = String(row.teamId);
    if (prev && prev.teamId !== row.teamId) byTeam.get(String(prev.teamId))?.delete(row.id);
    let set = byTeam.get(team);
    if (!set) {
      set = new Set();
      byTeam.set(team, set);
    }
    const added = !set.has(row.id);
    set.add(row.id);
    for (const l of rowListeners.get(row.id) ?? []) l();
    // A list recomputes only when membership or a field it filters on can have changed.
    if (added || !prev || prev.stateId !== row.stateId)
      for (const l of teamListeners.get(team) ?? []) l();
  };
  for (const l of bootstrap) if ("m" in l) put(l.d as Row);
  const load = performance.now() - t0;

  const f0 = performance.now();
  const listOf = (team: string) =>
    [...(byTeam.get(team) ?? [])]
      .map((id) => rows.get(id) as Row)
      .filter((r) => openStates.has(String(r.stateId)));
  const lists = teamIds.map((t) => listOf(t));
  const firstList = (performance.now() - f0) / lists.length;
  for (const t of teamIds) teamListeners.set(t, new Set([() => void listOf(t)]));

  // The row component of the edited issue re-renders; the list does not.
  let changed: (() => void) | null = null;
  rowListeners.set(String(rowInList?.id), new Set([() => changed?.()]));

  const run = async (label: string) => {
    const times: number[] = [];
    for (let r = 0; r < RUNS; r++) {
      const done = new Promise<void>((res) => {
        changed = res;
      });
      const s = performance.now();
      queueMicrotask(() =>
        put({ ...(rows.get(String(rowInList?.id)) as Row), title: `${label} ${r}` }),
      );
      await done;
      times.push(performance.now() - s);
    }
    return median(times);
  };
  const deltaMs = await run("B");
  const optimistic = await run("optB");
  return { option: "B (map pool)", load, firstList, delta: deltaMs, optimistic };
}

for (const fn of [today, optionA, optionB]) {
  results.push(await fn());
  (globalThis as { gc?: () => void }).gc?.();
}

console.log(
  `\n${ISSUES} issues, ${TEAMS} teams, ${SELECTORS} selectors (today), ${RUNS} runs, median ms\n`,
);
console.table(
  results.map((r) => ({
    option: r.option,
    load: ms(r.load),
    "first list": ms(r.firstList),
    "delta → list": ms(r.delta),
    "optimistic edit → list": ms(r.optimistic),
  })),
);
