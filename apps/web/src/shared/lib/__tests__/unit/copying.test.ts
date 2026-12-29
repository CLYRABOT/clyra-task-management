import { afterEach, describe, expect, it, vi } from "vitest";

const toast = vi.hoisted(() => Object.assign(vi.fn(), { error: vi.fn() }));
vi.mock("@clyra/ui/components/sonner", () => ({ toast }));

import { copyText } from "../../clipboard.ts";

function aClipboard(writeText: (text: string) => Promise<void>) {
  Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
}

afterEach(() => vi.clearAllMocks());

describe("Copying to the clipboard", () => {
  it("puts the text on the clipboard and says it was copied", async () => {
    // Given a browser that allows copying
    const writeText = vi.fn(() => Promise.resolve());
    aClipboard(writeText);
    // When a link is copied
    const copied = await copyText("https://clyra.test/acme/issue/ENG-1", "Link copied");
    // Then it is on the clipboard and the person is told
    expect(copied).toBe(true);
    expect(writeText).toHaveBeenCalledWith("https://clyra.test/acme/issue/ENG-1");
    expect(toast).toHaveBeenCalledWith("Link copied");
  });

  it("never claims success when the browser blocks copying, and says how to copy by hand", async () => {
    // Given a browser that refuses (plain http, or no user gesture)
    aClipboard(() => Promise.reject(new DOMException("denied", "NotAllowedError")));
    // When a link is copied
    const copied = await copyText("https://clyra.test/acme/issue/ENG-1", "Link copied");
    // Then the person learns it failed, not that it worked
    expect(copied).toBe(false);
    expect(toast).not.toHaveBeenCalled();
    expect(toast.error).toHaveBeenCalledWith(
      "Couldn't copy: your browser blocked it here. Select the text and copy it yourself.",
    );
  });

  it("stays quiet on success when the caller shows its own confirmation", async () => {
    aClipboard(() => Promise.resolve());
    expect(await copyText("eng-1-fix-login", "")).toBe(true);
    expect(toast).not.toHaveBeenCalled();
  });
});
