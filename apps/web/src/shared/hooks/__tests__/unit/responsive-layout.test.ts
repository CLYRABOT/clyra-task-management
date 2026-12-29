import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MEDIA } from "../../../constants/breakpoints.ts";
import { mediaMatches, useMediaQuery } from "../../use-media-query.ts";

/** A screen of the given width: jsdom has no layout, so matchMedia answers from it. */
function aScreen(initialWidth: number) {
  let width = initialWidth;
  const listeners = new Set<() => void>();
  const minWidth = (q: string) => Number(/min-width:\s*(\d+)px/.exec(q)?.[1] ?? 0);
  vi.stubGlobal("matchMedia", (query: string) => ({
    get matches() {
      return width >= minWidth(query);
    },
    addEventListener: (_: string, cb: () => void) => listeners.add(cb),
    removeEventListener: (_: string, cb: () => void) => listeners.delete(cb),
  }));
  return {
    resize(to: number) {
      width = to;
      act(() => {
        for (const cb of listeners) cb();
      });
    },
  };
}

afterEach(() => vi.unstubAllGlobals());

describe("Layout that follows the screen size", () => {
  it("switches layout when the window crosses a breakpoint", () => {
    // Given a phone-sized window
    const screen = aScreen(390);
    const { result } = renderHook(() => useMediaQuery(MEDIA.sm));
    expect(result.current).toBe(false);
    // When it widens past sm (a rotated tablet, a resized window)
    screen.resize(1024);
    // Then the wide layout is used
    expect(result.current).toBe(true);
  });

  it("answers for the current width from event handlers, such as opening the sidebar", () => {
    aScreen(1440);
    expect(mediaMatches(MEDIA.md)).toBe(true);
    aScreen(600);
    expect(mediaMatches(MEDIA.md)).toBe(false);
  });
});
