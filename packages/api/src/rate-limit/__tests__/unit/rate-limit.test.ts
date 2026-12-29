import { describe, expect, it } from "vitest";
import { fixedWindowLimiter } from "../../rate-limit.ts";

describe("fixedWindowLimiter", () => {
  it("allows the limit per window and key, then refuses until the window ends", () => {
    const limit = fixedWindowLimiter({ limit: 2, windowMs: 1000 });
    expect(limit("a", 0).ok).toBe(true);
    expect(limit("a", 10).ok).toBe(true);
    expect(limit("a", 20)).toEqual({ ok: false, retryAfterS: 1 });
    expect(limit("b", 20).ok).toBe(true);
    expect(limit("a", 1000).ok).toBe(true);
  });

  it("stays bounded in memory", () => {
    const limit = fixedWindowLimiter({ limit: 1, windowMs: 1000, maxKeys: 3 });
    for (const k of ["a", "b", "c", "d", "e"]) limit(k, 0);
    expect(limit("e", 1).ok).toBe(false);
  });
});
