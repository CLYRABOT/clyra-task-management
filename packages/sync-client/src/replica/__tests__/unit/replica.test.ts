import type { BootstrapLine, SyncAction } from "@clyra/domain";
import { describe, expect, it } from "vitest";
import { Replica, type Row, type StoredModel, type Writer } from "../../replica.ts";

const T1 = "team-1";
const T2 = "team-2";

/** A writer that records what TanStack DB would receive. */
function recorder() {
  const log: string[] = [];
  const writers = new Map<StoredModel, Writer>();
  const make = (m: StoredModel): Writer => ({
    begin: () => {},
    write: (msg) => log.push(`${m}:${msg.type}:${"key" in msg ? msg.key : msg.value.id}`),
    commit: () => true,
    markReady: () => {},
  });
  return { log, make, writers };
}

const issue = (id: string, teamId: string): Row => ({ id, teamId, title: id });
const line = (m: StoredModel, d: Row): BootstrapLine => ({ m, d });
const meta: BootstrapLine = {
  meta: { lastSyncId: 1, groups: [], schemaVersion: 1, principalId: "me" },
};
let seq = 10;
const act = (
  model: SyncAction["model"],
  action: SyncAction["action"],
  modelId: string,
  data: Record<string, unknown> | null = null,
): SyncAction => ({ syncId: ++seq, model, modelId, action, groups: [], data, clientTxId: null });

function seeded() {
  const r = new Replica();
  const rec = recorder();
  for (const m of ["issue", "issue_label", "issue_relation", "team"] as const)
    r.attach(m, rec.make(m));
  r.loadSnapshot([
    line("team", { id: T1 }),
    line("team", { id: T2 }),
    line("issue", issue("a", T1)),
    line("issue", issue("b", T1)),
    line("issue", issue("c", T2)),
    line("issue_label", { id: "la", issueId: "a", labelId: "bug" }),
    line("issue_relation", { id: "r-ab", issueId: "a", relatedIssueId: "b", type: "blocks" }),
    line("issue_relation", { id: "r-ac", issueId: "a", relatedIssueId: "c", type: "related" }),
    meta,
  ]);
  rec.log.length = 0;
  return { r, log: rec.log };
}

const ids = (r: Replica, m: StoredModel) => [...(r.rows.get(m)?.keys() ?? [])].sort();

describe("Replica relations", () => {
  it("deleting an issue removes its labels; relations go only when neither side is left", () => {
    const { r } = seeded();
    r.apply([act("issue", "D", "b")]);
    expect(ids(r, "issue_label")).toEqual(["la"]); // b had no labels; a's stay
    // r-ab: a is still here, so the link stays until the server says otherwise
    expect(ids(r, "issue_relation")).toEqual(["r-ab", "r-ac"]);
    r.apply([act("issue", "D", "a")]);
    expect(ids(r, "issue_label")).toEqual([]);
    expect(ids(r, "issue_relation")).toEqual(["r-ac"]); // c (team 2) is still visible
  });

  it("a team move (D then I in one batch) keeps labels and relations without flicker", () => {
    const { r, log } = seeded();
    r.apply([
      act("issue", "D", "a"),
      act("issue", "I", "a", { teamId: T2, title: "a" }),
      act("issue_label", "I", "la", { issueId: "a", labelId: "bug" }),
      act("issue_relation", "I", "r-ab", { issueId: "a", relatedIssueId: "b", type: "blocks" }),
    ]);
    expect(ids(r, "issue_label")).toEqual(["la"]);
    expect(ids(r, "issue_relation")).toEqual(["r-ab", "r-ac"]);
    expect(r.rows.get("issue")?.get("a")?.teamId).toBe(T2);
    expect(log.some((l) => l.startsWith("issue_label:delete"))).toBe(false);
    expect(log.some((l) => l.startsWith("issue_relation:delete"))).toBe(false);
  });

  it("moving away to a team we can't see drops the issue and what hung off it", () => {
    const { r } = seeded();
    r.apply([act("issue", "D", "c")]);
    expect(ids(r, "issue")).toEqual(["a", "b"]);
    // r-ac stays: a is still visible and the server sends the relation to a's team too
    expect(ids(r, "issue_relation")).toEqual(["r-ab", "r-ac"]);
  });

  it("losing a team drops its rows; cross-team relations survive while one side is visible", () => {
    const { r } = seeded();
    r.dropTeams([T1]);
    expect(ids(r, "team")).toEqual([T2]);
    expect(ids(r, "issue")).toEqual(["c"]);
    expect(ids(r, "issue_label")).toEqual([]);
    expect(ids(r, "issue_relation")).toEqual(["r-ac"]); // c still visible
    r.dropTeams([T2]);
    expect(ids(r, "issue_relation")).toEqual([]);
  });

  it("ignores updates to rows it doesn't hold and deletes of unknown rows", () => {
    const { r, log } = seeded();
    r.apply([act("issue", "U", "zzz", { title: "x" }), act("issue_relation", "D", "nope")]);
    expect(log).toEqual([]);
    expect(ids(r, "issue")).toEqual(["a", "b", "c"]);
  });

  it("a partial bootstrap adds a team without touching others", () => {
    const { r } = seeded();
    r.loadSnapshot(
      [
        line("team", { id: "team-3" }),
        line("issue", issue("d", "team-3")),
        line("issue_relation", { id: "r-ac", issueId: "a", relatedIssueId: "c", type: "related" }),
        meta,
      ],
      ["team-3"],
    );
    expect(ids(r, "issue")).toEqual(["a", "b", "c", "d"]);
    expect(ids(r, "issue_relation")).toEqual(["r-ab", "r-ac"]);
  });

  it("projects span teams: kept while one of their teams is held, milestones go with them", () => {
    const r = new Replica();
    r.loadSnapshot([
      line("team", { id: T1 }),
      line("team", { id: T2 }),
      line("project", { id: "p-both", teamIds: [T1, T2] }),
      line("project", { id: "p-1", teamIds: [T1] }),
      line("project_milestone", { id: "m-1", projectId: "p-1" }),
      line("project_milestone", { id: "m-both", projectId: "p-both" }),
      line("project_update", { id: "u-1", projectId: "p-1" }),
      line("project_update_reaction", { id: "ur-1", projectId: "p-1", updateId: "u-1" }),
      line("project_update", { id: "u-both", projectId: "p-both" }),
      line("project_dependency", { id: "d", projectId: "p-1", blockedById: "p-both" }),
      meta,
    ]);
    r.dropTeams([T1]);
    expect(ids(r, "project")).toEqual(["p-both"]);
    expect(ids(r, "project_milestone")).toEqual(["m-both"]);
    expect(ids(r, "project_update")).toEqual(["u-both"]);
    expect(ids(r, "project_update_reaction")).toEqual([]);
    // p-both is still here, so the dependency stays.
    expect(ids(r, "project_dependency")).toEqual(["d"]);

    // A team change arrives as D then I in one batch: the project and its milestone stay.
    r.apply([
      act("project", "D", "p-both"),
      act("project", "I", "p-both", { teamIds: [T2], name: "moved" }),
    ]);
    expect(ids(r, "project_milestone")).toEqual(["m-both"]);
    r.apply([act("project", "D", "p-both")]);
    expect(ids(r, "project_milestone")).toEqual([]);
    expect(ids(r, "project_update")).toEqual([]);
    expect(ids(r, "project_dependency")).toEqual([]);
  });
});
