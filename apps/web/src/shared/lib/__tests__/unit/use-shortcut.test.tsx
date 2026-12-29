import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { useShortcut } from "../../shortcuts.ts";

const press = (code: string, init: KeyboardEventInit = {}) =>
  act(() => {
    window.dispatchEvent(new KeyboardEvent("keydown", { code, key: code.slice(3), ...init }));
  });

describe("useShortcut", () => {
  it("matches keys written in any case", () => {
    const run = vi.fn();
    const { unmount } = renderHook(() =>
      useShortcut({ id: "t.remind", keys: "Shift+H", label: "Remind me", group: "Test" }, run),
    );
    press("KeyH", { shiftKey: true });
    expect(run).toHaveBeenCalledTimes(1);
    press("KeyH");
    expect(run).toHaveBeenCalledTimes(1);
    unmount();
  });
});
