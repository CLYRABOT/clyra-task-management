import { describe, expect, it } from "vitest";
import { changedChars } from "../../index.ts";

// How big an edit is decides whether a document's followers hear about it (DOC13).
describe("Edit size: how many characters an edit changed", () => {
  it("counts nothing when the text is unchanged", () => {
    expect(changedChars("hello world", "hello world")).toBe(0);
  });

  it("counts only the inserted words, not the untouched start and end", () => {
    expect(changedChars("hello world", "hello brave world")).toBe(6);
  });

  it("counts every character of cleared text", () => {
    expect(changedChars("abc", "")).toBe(3);
  });

  it("counts one character for one repeated letter added", () => {
    expect(changedChars("aaa", "aaaa")).toBe(1);
  });
});
