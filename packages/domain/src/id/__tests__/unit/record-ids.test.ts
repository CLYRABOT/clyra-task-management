import { describe, expect, it } from "vitest";
import { newId } from "../../index.ts";

describe("Record ids", () => {
  it("are UUIDv7 values", () => {
    expect(newId()).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
  });

  it("sort in the order they were made", () => {
    const first = newId();
    const second = newId();
    expect(first < second).toBe(true);
  });
});
