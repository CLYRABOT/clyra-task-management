import { describe, expect, it } from "vitest";
import { type Cache, memoryCache } from "../../../cache/index.ts";
import { authSecondaryStorage } from "../../index.ts";

const silent = { info: () => {}, warn: () => {} };

describe("authSecondaryStorage", () => {
  it("clears the auth namespace on reconnect after a missed delete", async () => {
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
