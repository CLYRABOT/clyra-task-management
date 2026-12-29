import { describe, expect, it } from "vitest";
import { cleanFileName } from "../../attachment.ts";

describe("cleanFileName", () => {
  it("drops path separators, quotes and control characters", () => {
    expect(cleanFileName('../../etc/pa"ss\nwd.txt')).toBe("....etcpasswd.txt");
    expect(cleanFileName("  report final.pdf ")).toBe("report final.pdf");
  });
  it("never returns an empty name", () => {
    expect(cleanFileName("///")).toBe("file");
  });
});
