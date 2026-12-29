import { describe, expect, it } from "vitest";
import { composerDefaults } from "../../model/composer-defaults.ts";
import { EMPTY_FILTER, ME, NONE, toggleSetValue } from "../../model/filters.ts";

describe("composerDefaults", () => {
  it("starts from the tab", () => {
    expect(composerDefaults("active", EMPTY_FILTER, "u1").status).toBe("active");
    expect(composerDefaults("planned", EMPTY_FILTER, "u1").status).toBe("planned");
    expect(composerDefaults("all", EMPTY_FILTER, "u1")).toEqual({
      status: "planned",
      priority: 0,
      ownerId: null,
      labelIds: [],
    });
  });

  it("takes values the filters ask for, so the new initiative stays visible", () => {
    let f = toggleSetValue(EMPTY_FILTER, "status", "proposed");
    f = toggleSetValue(f, "priority", "2");
    f = toggleSetValue(f, "owner", ME);
    f = toggleSetValue(f, "label", "l1");
    f = toggleSetValue(f, "label", NONE);
    expect(composerDefaults("planned", f, "u1")).toEqual({
      status: "proposed",
      priority: 2,
      ownerId: "u1",
      labelIds: ["l1"],
    });
  });

  it("ignores a filtered status outside the tab and ambiguous owners", () => {
    let f = toggleSetValue(EMPTY_FILTER, "status", "completed");
    f = toggleSetValue(f, "owner", "u2");
    f = toggleSetValue(f, "owner", "u3");
    const d = composerDefaults("active", f, "u1");
    expect(d.status).toBe("active");
    expect(d.ownerId).toBeNull();
  });
});
