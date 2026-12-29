import { describe, expect, it } from "vitest";
import { changedChars } from "../../index.ts";

describe("changedChars", () => {
  it("counts what differs once the common start and end are gone", () => {
    expect(changedChars("hello world", "hello world")).toBe(0);
    expect(changedChars("hello world", "hello brave world")).toBe(6);
    expect(changedChars("abc", "")).toBe(3);
    expect(changedChars("aaa", "aaaa")).toBe(1);
  });
});
