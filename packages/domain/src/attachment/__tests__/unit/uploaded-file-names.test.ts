import { describe, expect, it } from "vitest";
import { cleanFileName } from "../../index.ts";

describe("Names of uploaded files", () => {
  it("strips path separators, quotes and control characters so a name can't escape its folder", () => {
    expect(cleanFileName('../../etc/pa"ss\nwd.txt')).toBe("....etcpasswd.txt");
  });

  it("keeps inner spaces and trims the outer ones", () => {
    expect(cleanFileName("  report final.pdf ")).toBe("report final.pdf");
  });

  it("names a file 'file' when nothing of its name survives", () => {
    expect(cleanFileName("///")).toBe("file");
  });
});
