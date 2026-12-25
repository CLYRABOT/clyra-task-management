import { describe, expect, it } from "vitest";
import { redisCache } from "../../redis/index.ts";
import { type Cache, memoryCache } from "../index.ts";

const silent = { info: () => {}, warn: () => {} };

function contract(name: string, make: () => Cache, skip = false) {
  describe.skipIf(skip)(name, () => {
    it("gets, sets, deletes and expires", async () => {
      const c = make();
      const key = `t:${crypto.randomUUID()}`;
      expect(await c.get(key)).toBeNull();
      await c.set(key, "a", 60);
      expect(await c.get(key)).toBe("a");
      expect(await c.getAndDelete(key)).toBe("a");
      expect(await c.get(key)).toBeNull();
      await c.close();
    });

    it("increments with a fixed window", async () => {
      const c = make();
      const key = `t:${crypto.randomUUID()}`;
      expect(await c.increment(key, 60)).toBe(1);
      expect(await c.increment(key, 60)).toBe(2);
      await c.delete(key);
      await c.close();
    });

    it("deletes by prefix", async () => {
      const c = make();
      const p = `t:${crypto.randomUUID()}:`;
      await c.set(`${p}a`, "1");
      await c.set(`${p}b`, "2");
      await c.set(`${p.slice(0, -1)}x`, "3");
      expect(await c.deletePrefix(p)).toBe(2);
      expect(await c.get(`${p}a`)).toBeNull();
      await c.delete(`${p.slice(0, -1)}x`);
      await c.close();
    });

    it("remember loads once", async () => {
      const c = make();
      const key = `t:${crypto.randomUUID()}`;
      let calls = 0;
      const load = async () => ({ n: ++calls });
      expect(await c.remember(key, 60, load)).toEqual({ n: 1 });
      expect(await c.remember(key, 60, load)).toEqual({ n: 1 });
      await c.delete(key);
      await c.close();
    });
  });
}

contract("memoryCache", () => memoryCache());
// Integration: runs when REDIS_URL points at Redis/Valkey (pnpm db:up locally).
contract(
  "redisCache",
  () => redisCache({ url: process.env.REDIS_URL ?? "", log: silent, prefix: "clyra-test:" }),
  !process.env.REDIS_URL,
);

describe("memoryCache specifics", () => {
  it("expires entries and evicts the oldest past maxEntries", async () => {
    let t = 0;
    const c = memoryCache({ maxEntries: 2, now: () => t });
    await c.set("a", "1", 1);
    t = 1500;
    expect(await c.get("a")).toBeNull();
    await c.set("x", "1");
    await c.set("y", "2");
    await c.set("z", "3");
    expect(await c.get("x")).toBeNull();
    expect(await c.get("z")).toBe("3");
  });
});

describe("authSecondaryStorage", () => {
  it("clears the auth namespace on reconnect after a missed delete", async () => {
    const { authSecondaryStorage } = await import("../../auth-storage/index.ts");
    const backing = memoryCache();
    let reconnect = () => {};
    let down = false;
    const flaky: Cache = {
      ...backing,
      delete: async (k) => {
        if (down) throw new Error("down");
        return backing.delete(k);
      },
      onReconnect: (l) => {
        reconnect = l;
      },
    };
    const storage = authSecondaryStorage(flaky, silent);
    await storage.set("session-a", "x", 60);
    await backing.set("other", "kept");
    down = true;
    await storage.delete("session-a"); // fails soft while "Redis" is down
    expect(await storage.get("session-a")).toBe("x"); // stale entry still there
    down = false;
    reconnect();
    await new Promise((r) => setTimeout(r, 0));
    expect(await storage.get("session-a")).toBeNull();
    expect(await backing.get("other")).toBe("kept");
  });
});
