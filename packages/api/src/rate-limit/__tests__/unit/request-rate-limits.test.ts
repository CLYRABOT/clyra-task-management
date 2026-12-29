import { describe, expect, it } from "vitest";
import { fixedWindowLimiter } from "../../index.ts";

describe("Request rate limits", () => {
  /** Two requests per second per caller. */
  const twoPerSecond = () => fixedWindowLimiter({ limit: 2, windowMs: 1000 });

  it("allows a caller up to the limit within one window", () => {
    const limit = twoPerSecond();
    expect(limit("a", 0).ok).toBe(true);
    expect(limit("a", 10).ok).toBe(true);
  });

  it("refuses the next request and says when to retry", () => {
    const limit = twoPerSecond();
    limit("a", 0);
    limit("a", 10);
    expect(limit("a", 20)).toEqual({ ok: false, retryAfterS: 1 });
  });

  it("counts each caller separately", () => {
    const limit = twoPerSecond();
    limit("a", 0);
    limit("a", 10);
    expect(limit("b", 20).ok).toBe(true);
  });

  it("allows the caller again once the window has ended", () => {
    const limit = twoPerSecond();
    limit("a", 0);
    limit("a", 10);
    limit("a", 20);
    expect(limit("a", 1000).ok).toBe(true);
  });

  it("keeps limiting the newest callers when it forgets old ones to stay bounded in memory", () => {
    // Given room for three callers and five who each used their one request
    const limit = fixedWindowLimiter({ limit: 1, windowMs: 1000, maxKeys: 3 });
    for (const k of ["a", "b", "c", "d", "e"]) limit(k, 0);
    // Then the latest caller is still held to the limit
    expect(limit("e", 1).ok).toBe(false);
  });
});
