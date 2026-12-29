import { describe, expect, it } from "vitest";
import { type Cache, memoryCache } from "../../../cache/index.ts";
import { authSecondaryStorage } from "../../index.ts";

const silent = { info: () => {}, warn: () => {} };

/** A cache that can go down: deletes fail while it is, and it reports when it is back. */
function aFlakyCache() {
  const backing = memoryCache();
  const state = { down: false, reconnect: () => {} };
  const cache: Cache = {
    ...backing,
    delete: async (k) => {
      if (state.down) throw new Error("down");
      return backing.delete(k);
    },
    onReconnect: (listener) => {
      state.reconnect = listener;
    },
  };
  return { backing, cache, state };
}

describe("Auth sessions in the cache during an outage", () => {
  it("keeps working while a sign-out can't reach the cache, leaving the session behind", async () => {
    // Given a session stored in a cache that then goes down
    const { cache, state } = aFlakyCache();
    const storage = authSecondaryStorage(cache, silent);
    await storage.set("session-a", "x", 60);
    state.down = true;
    // When the session is signed out
    await storage.delete("session-a");
    // Then the sign-out doesn't fail, but the stale entry is still there
    expect(await storage.get("session-a")).toBe("x");
  });

  it("clears the auth entries a missed sign-out left behind once the cache is back", async () => {
    const { cache, state } = aFlakyCache();
    const storage = authSecondaryStorage(cache, silent);
    await storage.set("session-a", "x", 60);
    state.down = true;
    await storage.delete("session-a");
    // When the cache reconnects
    state.down = false;
    state.reconnect();
    await new Promise((r) => setTimeout(r, 0));
    expect(await storage.get("session-a")).toBeNull();
  });

  it("leaves other cached data alone when it clears the auth entries", async () => {
    const { backing, cache, state } = aFlakyCache();
    const storage = authSecondaryStorage(cache, silent);
    await storage.set("session-a", "x", 60);
    await backing.set("other", "kept");
    state.down = true;
    await storage.delete("session-a");
    state.down = false;
    state.reconnect();
    await new Promise((r) => setTimeout(r, 0));
    expect(await backing.get("other")).toBe("kept");
  });
});
