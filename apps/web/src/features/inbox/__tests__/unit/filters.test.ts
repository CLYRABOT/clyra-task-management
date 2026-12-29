import { describe, expect, it } from "vitest";
import {
  facetCounts,
  facetValues,
  hasFilters,
  inboxTabOf,
  matchesFilters,
  SYSTEM_ACTOR,
  toggleFilter,
} from "../../model/filters.ts";

const facts = { teamId: "t1", projectId: "p1", priority: 1, statusType: "started" };
const base = { actorId: "ada", projectId: null, documentId: null, initiativeId: null };

describe("inbox filters", () => {
  it("puts what needs you in Priority and the rest in Other", () => {
    expect(inboxTabOf("issue_assigned")).toBe("priority");
    expect(inboxTabOf("issue_sla_breached")).toBe("priority");
    expect(inboxTabOf("issue_comment")).toBe("other");
    expect(inboxTabOf("reminder")).toBe("other");
  });

  it("reads facet values from the notification and its subject", () => {
    const v = facetValues({ ...base, type: "issue_sla_breached", actorId: null }, facts);
    expect(v).toMatchObject({
      type: "sla",
      from: SYSTEM_ACTOR,
      team: "t1",
      project: "p1",
      priority: "1",
      statusType: "started",
    });
  });

  it("ORs within a facet and ANDs across facets", () => {
    const v = facetValues({ ...base, type: "issue_assigned" }, facts);
    expect(matchesFilters(v, { team: ["t1", "t2"] })).toBe(true);
    expect(matchesFilters(v, { team: ["t2"] })).toBe(false);
    expect(matchesFilters(v, { team: ["t1"], type: ["mentions"] })).toBe(false);
    expect(matchesFilters(v, { team: ["t1"], type: ["mentions"] }, "type")).toBe(true);
  });

  it("counts rows per option, ignoring the facet's own filter", () => {
    const a = facetValues({ ...base, type: "issue_assigned" }, facts);
    const b = facetValues({ ...base, type: "issue_comment" }, { ...facts, teamId: "t2" });
    const entries = [
      { key: "issue:a", values: a },
      { key: "issue:a", values: a },
      { key: "issue:b", values: b },
    ];
    const counts = facetCounts(entries, { team: ["t1"] });
    expect(counts.team.get("t1")).toBe(1);
    expect(counts.team.get("t2")).toBe(1);
    expect(counts.type.get("assignments")).toBe(1);
    expect(counts.type.get("comments")).toBeUndefined();
  });

  it("toggles values and drops emptied facets", () => {
    const one = toggleFilter({}, "team", "t1");
    expect(one).toEqual({ team: ["t1"] });
    expect(hasFilters(toggleFilter(one, "team", "t1"))).toBe(false);
  });
});
