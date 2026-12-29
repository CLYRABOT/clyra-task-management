import { describe, expect, it } from "vitest";
import { memoryCache } from "../../index.ts";
import { contract } from "../cache-contract.ts";

contract("memoryCache", () => memoryCache());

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
