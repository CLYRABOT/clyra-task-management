import { describe, expect, it } from "vitest";
import { sniffImageType } from "../../index.ts";

describe("Checking what an uploaded image really is", () => {
  it("recognises a PNG by its content", () => {
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    expect(sniffImageType(png)).toBe("image/png");
  });

  it("recognises a JPEG by its content", () => {
    expect(sniffImageType(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe("image/jpeg");
  });

  it("refuses HTML uploaded as an image, so it can't run as a page", () => {
    expect(sniffImageType(new TextEncoder().encode("<script>alert(1)</script>"))).toBeNull();
  });
});
