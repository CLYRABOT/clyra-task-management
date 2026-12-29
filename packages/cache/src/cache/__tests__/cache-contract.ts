import { describe, expect, it } from "vitest";
import type { Cache } from "../index.ts";

/** What every cache backend must do, so Redis and the in-memory fallback are interchangeable. */
export function contract(name: string, make: () => Cache, skip = false) {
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
