import { describe, expect, it } from "vitest";
import { memoryCache } from "../../index.ts";
import { contract } from "../cache-contract.ts";

contract("in-memory fallback", () => memoryCache());

describe("In-memory cache limits", () => {
  it("forgets an entry once its time to live has passed", async () => {
    let t = 0;
    const c = memoryCache({ now: () => t });
    await c.set("a", "1", 1);
    // When 1.5 s pass on a 1 s entry
    t = 1500;
    expect(await c.get("a")).toBeNull();
  });

  it("evicts the oldest entry when it is full", async () => {
    // Given room for two entries
    const c = memoryCache({ maxEntries: 2 });
    await c.set("x", "1");
    await c.set("y", "2");
    await c.set("z", "3");
    expect(await c.get("x")).toBeNull();
    expect(await c.get("z")).toBe("3");
  });
});
