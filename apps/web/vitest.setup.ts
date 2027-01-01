import { cleanup } from "@testing-library/react";
import { afterEach } from "vitest";

// jsdom has neither; Radix popovers and cmdk lists (the pickers) call them on open.
class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
globalThis.ResizeObserver ??= ResizeObserverStub as unknown as typeof ResizeObserver;
// Tests of dev tooling run in node, with no DOM.
if (typeof Element !== "undefined") Element.prototype.scrollIntoView ??= () => {};

afterEach(() => cleanup());
