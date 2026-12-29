import { describe, expect, it } from "vitest";
import type { Cache } from "../index.ts";

/** What every cache backend must do, so Redis and the in-memory fallback are interchangeable. */
export function contract(name: string, make: () => Cache, skip = false) {
  describe.skipIf(skip)(`Cache backend: ${name}`, () => {
    it("misses a key that was never set", async () => {
      const c = make();
      expect(await c.get(`t:${crypto.randomUUID()}`)).toBeNull();
      await c.close();
    });

    it("returns what was stored under a key", async () => {
      const c = make();
      const key = `t:${crypto.randomUUID()}`;
      await c.set(key, "a", 60);
      expect(await c.get(key)).toBe("a");
      await c.delete(key);
      await c.close();
    });

    it("hands a value out only once when it is taken (one-time tokens)", async () => {
      const c = make();
      const key = `t:${crypto.randomUUID()}`;
      await c.set(key, "a", 60);
      expect(await c.getAndDelete(key)).toBe("a");
      expect(await c.get(key)).toBeNull();
      await c.close();
    });

    it("counts up within a window, for rate limits", async () => {
      const c = make();
      const key = `t:${crypto.randomUUID()}`;
      expect(await c.increment(key, 60)).toBe(1);
      expect(await c.increment(key, 60)).toBe(2);
      await c.delete(key);
      await c.close();
    });

    it("forgets every key under a prefix and only those", async () => {
      // Given two keys under the prefix and a neighbour that only shares its start
      const c = make();
      const p = `t:${crypto.randomUUID()}:`;
      const neighbour = `${p.slice(0, -1)}x`;
      await c.set(`${p}a`, "1");
      await c.set(`${p}b`, "2");
      await c.set(neighbour, "3");
      // Then deleting the prefix removes just the two
      expect(await c.deletePrefix(p)).toBe(2);
      expect(await c.get(`${p}a`)).toBeNull();
      expect(await c.get(neighbour)).toBe("3");
      await c.delete(neighbour);
      await c.close();
    });

    it("loads a remembered value once and serves it from the cache afterwards", async () => {
      const c = make();
      const key = `t:${crypto.randomUUID()}`;
      let loads = 0;
      const load = async () => ({ n: ++loads });
      expect(await c.remember(key, 60, load)).toEqual({ n: 1 });
      expect(await c.remember(key, 60, load)).toEqual({ n: 1 });
      await c.delete(key);
      await c.close();
    });
  });
}
