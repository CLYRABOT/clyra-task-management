import { describe, expect, it } from "vitest";
import { type CollectionLike, combineSources, rowSource } from "../../index.ts";

type Issue = { id: string; teamId: string; title: string };

/** A collection whose changes the test commits by hand, as a delta or an optimistic edit would. */
function aCollection(rows: Issue[]) {
  const map = new Map(rows.map((r) => [r.id, r]));
  const listeners = new Set<(c: { key: string }[]) => void>();
  const collection: CollectionLike<Issue> = {
    get: (id) => map.get(id),
    get toArray() {
      return [...map.values()];
    },
    subscribeChanges(cb) {
      listeners.add(cb);
      return { unsubscribe: () => listeners.delete(cb) };
    },
  };
  const commit = (put: Issue[], remove: string[] = []) => {
    for (const r of put) map.set(r.id, r);
    for (const id of remove) map.delete(id);
    for (const l of listeners)
      l([...put.map((r) => ({ key: r.id })), ...remove.map((key) => ({ key }))]);
  };
  return { collection, commit };
}

const a = { id: "a", teamId: "eng", title: "A" };
const b = { id: "b", teamId: "eng", title: "B" };
const c = { id: "c", teamId: "design", title: "C" };

describe("Reading rows from the pool", () => {
  it("tells readers exactly which rows changed", () => {
    // Given a source with a reader
    const { collection, commit } = aCollection([a, b, c]);
    const issues = rowSource(collection);
    const heard: string[][] = [];
    issues.subscribe((ids) => heard.push([...ids]));
    // When one delta changes two issues
    commit([
      { ...a, title: "A2" },
      { ...c, title: "C2" },
    ]);
    // Then the reader hears those two ids, once
    expect(heard).toEqual([["a", "c"]]);
  });

  it("finds a team's issues through an index", () => {
    const { collection } = aCollection([a, b, c]);
    const issues = rowSource(collection);
    expect([...issues.idsBy("teamId", "eng")].sort()).toEqual(["a", "b"]);
    expect([...issues.idsBy("teamId", "nobody")]).toEqual([]);
  });

  it("moves an issue between teams in the index when its team changes", () => {
    // Given the index of teams is in use
    const { collection, commit } = aCollection([a, b, c]);
    const issues = rowSource(collection);
    issues.idsBy("teamId", "eng");
    // When issue a moves to design
    let indexWhenHeard: string[] = [];
    issues.subscribe(() => {
      indexWhenHeard = [...issues.idsBy("teamId", "design")].sort();
    });
    commit([{ ...a, teamId: "design" }]);
    // Then readers already see it under its new team when they hear of the change
    expect(indexWhenHeard).toEqual(["a", "c"]);
    expect([...issues.idsBy("teamId", "eng")]).toEqual(["b"]);
  });

  it("drops a deleted issue from the index", () => {
    const { collection, commit } = aCollection([a, b, c]);
    const issues = rowSource(collection);
    issues.idsBy("teamId", "eng");
    commit([], ["b"]);
    expect([...issues.idsBy("teamId", "eng")]).toEqual(["a"]);
  });

  it("gives the same list of rows until something changes", () => {
    // Same list ⇒ React skips work that depends on it
    const { collection, commit } = aCollection([a, b]);
    const issues = rowSource(collection);
    const first = issues.rows();
    expect(issues.rows()).toBe(first);
    commit([{ ...b, title: "B2" }]);
    expect(issues.rows()).not.toBe(first);
    expect(issues.rows().map((r) => r.title)).toEqual(["A", "B2"]);
  });

  it("stops telling readers once they unsubscribe", () => {
    const { collection, commit } = aCollection([a]);
    const issues = rowSource(collection);
    let calls = 0;
    const off = issues.subscribe(() => calls++);
    off();
    commit([{ ...a, title: "A2" }]);
    expect(calls).toBe(0);
  });
});

describe("Reading rows from a TanStack DB collection", () => {
  it("hears an optimistic edit and shows it, before the server answers", async () => {
    const { createCollection, createTransaction } = await import("@tanstack/db");
    type Sync = { begin(): void; write(m: unknown): void; commit(): void; markReady(): void };
    const hold: { sync?: Sync } = {};
    const collection = createCollection<Issue, string>({
      id: "pool-test",
      getKey: (r) => r.id,
      startSync: true,
      gcTime: 0,
      sync: {
        sync: (p) => {
          hold.sync = p as unknown as Sync;
        },
      },
    });
    hold.sync?.begin();
    for (const value of [a, b]) hold.sync?.write({ type: "insert", value });
    hold.sync?.commit();
    hold.sync?.markReady();
    await collection.toArrayWhenReady();

    const issues = rowSource(collection as unknown as Parameters<typeof rowSource<Issue>>[0]);
    const untouched = issues.get("b");
    const heard: string[][] = [];
    issues.subscribe((ids) => heard.push([...ids]));
    const tx = createTransaction({ mutationFn: () => new Promise(() => {}) });
    tx.mutate(() =>
      collection.update("a", (d) => {
        d.title = "Renamed";
      }),
    );
    await new Promise((r) => setTimeout(r, 0));

    expect(heard).toEqual([["a"]]);
    expect(issues.get("a")?.title).toBe("Renamed");
    // The other issue is the same object as before, so its row component skips the render
    expect(issues.get("b")).toBe(untouched);
  });
});

describe("Reading rows across open workspaces", () => {
  it("finds a row by id in whichever workspace holds it, and hears changes in both", () => {
    const one = aCollection([a]);
    const two = aCollection([c]);
    const both = combineSources([rowSource(one.collection), rowSource(two.collection)]);
    expect(both.get("c")).toBe(c);
    expect(both.rows().map((r) => r.id)).toEqual(["a", "c"]);
    const heard: string[] = [];
    both.subscribe((ids) => heard.push(...ids));
    two.commit([{ ...c, title: "C2" }]);
    expect(heard).toEqual(["c"]);
    expect(both.rows().map((r) => r.title)).toEqual(["A", "C2"]);
  });
});
