import { describe, expect, it } from "vitest";
import { dropIndex, orderAt } from "../../model/order.ts";

const list = [
  { id: "a", sortOrder: 1 },
  { id: "b", sortOrder: 2 },
  { id: "c", sortOrder: 3 },
];

describe("favorite ordering", () => {
  it("takes a value between the new neighbours", () => {
    expect(orderAt(list, 0)).toBe(0);
    expect(orderAt(list, 1)).toBe(1.5);
    expect(orderAt(list, 3)).toBe(4);
    expect(orderAt([], 0)).toBe(1);
  });

  it("drops before or after the target, ignoring the dragged item", () => {
    expect(dropIndex(list, "c", "a", false)).toBe(0);
    expect(dropIndex(list, "a", "b", true)).toBe(1);
    expect(dropIndex(list, "a", "c", true)).toBe(2);
    expect(dropIndex(list, "a", "missing", false)).toBe(2);
    // a moved after b: between b (2) and c (3).
    const rest = list.filter((i) => i.id !== "a");
    expect(orderAt(rest, dropIndex(list, "a", "b", true))).toBe(2.5);
  });
});
