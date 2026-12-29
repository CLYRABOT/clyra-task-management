import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useNow } from "../../use-now.ts";

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-29T09:00:00Z"));
});
afterEach(() => vi.useRealTimers());

describe("Text that depends on the time", () => {
  it("moves on every minute by default, so snoozed notifications come back on time", () => {
    const { result } = renderHook(() => useNow());
    expect(result.current).toBe(Date.parse("2026-12-29T09:00:00Z"));
    act(() => vi.advanceTimersByTime(60_000));
    expect(result.current).toBe(Date.parse("2026-12-29T09:01:00Z"));
  });

  it("stays put between ticks, so lists don't re-sort while someone reads them", () => {
    const { result } = renderHook(() => useNow(60_000));
    act(() => vi.advanceTimersByTime(59_000));
    expect(result.current).toBe(Date.parse("2026-12-29T09:00:00Z"));
  });
});
