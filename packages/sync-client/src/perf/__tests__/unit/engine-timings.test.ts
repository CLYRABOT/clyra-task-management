import { beforeEach, describe, expect, it } from "vitest";
import {
  perfSnapshot,
  recentMedian,
  record,
  resetPerf,
  startTimer,
  subscribePerf,
} from "../../index.ts";

const flush = () => new Promise<void>((r) => queueMicrotask(r));

describe("Engine timings for the dev overlay", () => {
  beforeEach(async () => {
    resetPerf();
    await flush();
  });

  it("keeps the count, last, worst and median of each measured step", async () => {
    // Given three delta applications of 2, 9 and 4 ms
    for (const ms of [2, 9, 4]) record("delta.apply", ms);
    await flush();
    // Then the overlay can show how often, how slow at worst and how slow usually
    const stat = perfSnapshot().get("delta.apply");
    expect(stat).toMatchObject({ count: 3, last: 4, max: 9, total: 15 });
    expect(stat && recentMedian(stat)).toBe(4);
  });

  it("keeps only the 50 most recent timings, but counts them all", async () => {
    for (let i = 1; i <= 60; i++) record("mutate.roundtrip", i);
    await flush();
    const stat = perfSnapshot().get("mutate.roundtrip");
    expect(stat?.count).toBe(60);
    expect(stat?.recent).toHaveLength(50);
    expect(stat?.recent[0]).toBe(11);
  });

  it("tells listeners once per burst of timings, with a new snapshot", async () => {
    const before = perfSnapshot();
    let calls = 0;
    const off = subscribePerf(() => calls++);
    record("delta.apply", 1);
    record("delta.apply", 2);
    await flush();
    off();
    expect(calls).toBe(1);
    expect(perfSnapshot()).not.toBe(before);
  });

  it("records a timer when it is stopped", async () => {
    const stop = startTimer("bootstrap.fetch");
    const ms = stop();
    await flush();
    expect(perfSnapshot().get("bootstrap.fetch")).toMatchObject({ count: 1, last: ms });
  });
});
