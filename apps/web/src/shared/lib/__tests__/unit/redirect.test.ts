import { describe, expect, it } from "vitest";
import { safeRedirect } from "../../redirect.ts";

describe("safeRedirect", () => {
  it("allows in-app paths", () => {
    expect(safeRedirect("/invite/abc")).toBe("/invite/abc");
    expect(safeRedirect("/acme?x=1")).toBe("/acme?x=1");
  });
  it("rejects anything that could leave the app", () => {
    for (const v of [
      "https://evil.com",
      "//evil.com",
      "/\\evil.com",
      "javascript:alert(1)",
      "",
      42,
      undefined,
    ]) {
      expect(safeRedirect(v)).toBeUndefined();
    }
  });
});
