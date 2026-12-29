import type { BootstrapLine, SyncAction } from "@clyra/domain";
import { describe, expect, it } from "vitest";
import { Replica, type Row, type StoredModel, type Writer } from "../../index.ts";

const T1 = "team-1";
const T2 = "team-2";

const anIssue = (id: string, teamId: string): Row => ({ id, teamId, title: id });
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

/**
 * A replica holding two teams: issues a and b in team 1, c in team 2; a has a label; a blocks b
 * and is related to c (a cross-team relation). `writes` logs what TanStack DB would receive.
 */
function aReplicaWithTwoTeams() {
  const replica = new Replica();
  const writes: string[] = [];
  const writer = (m: StoredModel): Writer => ({
    begin: () => {},
    write: (msg) => writes.push(`${m}:${msg.type}:${"key" in msg ? msg.key : msg.value.id}`),
    commit: () => true,
    markReady: () => {},
  });
  for (const m of ["issue", "issue_label", "issue_relation", "team"] as const)
    replica.attach(m, writer(m));
  replica.loadSnapshot([
    line("team", { id: T1 }),
    line("team", { id: T2 }),
    line("issue", anIssue("a", T1)),
    line("issue", anIssue("b", T1)),
    line("issue", anIssue("c", T2)),
    line("issue_label", { id: "la", issueId: "a", labelId: "bug" }),
    line("issue_relation", { id: "r-ab", issueId: "a", relatedIssueId: "b", type: "blocks" }),
    line("issue_relation", { id: "r-ac", issueId: "a", relatedIssueId: "c", type: "related" }),
    meta,
  ]);
  writes.length = 0;
  return { replica, writes };
}

/**
 * Two teams' projects: p-both spans both teams, p-1 only team 1. Each has a milestone and an
 * update (p-1's has a reaction), and p-1 is blocked by p-both.
 */
function aReplicaWithProjects() {
  const replica = new Replica();
  replica.loadSnapshot([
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
  return replica;
}

const ids = (r: Replica, m: StoredModel) => [...(r.rows.get(m)?.keys() ?? [])].sort();

describe("Replica: which rows stay visible", () => {
  describe("deleted issues", () => {
    it("removes a deleted issue's labels and leaves other issues' labels", () => {
      const { replica } = aReplicaWithTwoTeams();
      replica.apply([act("issue", "D", "b")]);
      expect(ids(replica, "issue_label")).toEqual(["la"]);
      replica.apply([act("issue", "D", "a")]);
      expect(ids(replica, "issue_label")).toEqual([]);
    });

    it("keeps a relation until neither of its issues is left", () => {
      const { replica } = aReplicaWithTwoTeams();
      // b goes, but a is still here: the link stays until the server says otherwise
      replica.apply([act("issue", "D", "b")]);
      expect(ids(replica, "issue_relation")).toEqual(["r-ab", "r-ac"]);
      // a goes too: a→b has no side left, a→c still has c
      replica.apply([act("issue", "D", "a")]);
      expect(ids(replica, "issue_relation")).toEqual(["r-ac"]);
    });

    it("drops an issue that moved to a hidden team, but keeps its relation to a visible one", () => {
      const { replica } = aReplicaWithTwoTeams();
      replica.apply([act("issue", "D", "c")]);
      expect(ids(replica, "issue")).toEqual(["a", "b"]);
      // The server sends the relation to a's team too, so it stays
      expect(ids(replica, "issue_relation")).toEqual(["r-ab", "r-ac"]);
    });
  });

  describe("an issue moving between visible teams (D then I in one batch)", () => {
    const moveAToTeam2 = [
      act("issue", "D", "a"),
      act("issue", "I", "a", { teamId: T2, title: "a" }),
      act("issue_label", "I", "la", { issueId: "a", labelId: "bug" }),
      act("issue_relation", "I", "r-ab", { issueId: "a", relatedIssueId: "b", type: "blocks" }),
    ];

    it("keeps the issue, now in its new team, with its labels and relations", () => {
      const { replica } = aReplicaWithTwoTeams();
      replica.apply(moveAToTeam2);
      expect(replica.rows.get("issue")?.get("a")?.teamId).toBe(T2);
      expect(ids(replica, "issue_label")).toEqual(["la"]);
      expect(ids(replica, "issue_relation")).toEqual(["r-ab", "r-ac"]);
    });

    it("never deletes its labels or relations on the way, so nothing flickers", () => {
      const { replica, writes } = aReplicaWithTwoTeams();
      replica.apply(moveAToTeam2);
      expect(writes.some((l) => l.startsWith("issue_label:delete"))).toBe(false);
      expect(writes.some((l) => l.startsWith("issue_relation:delete"))).toBe(false);
    });
  });

  describe("losing and gaining teams", () => {
    it("drops a lost team with its issues and their labels", () => {
      const { replica } = aReplicaWithTwoTeams();
      replica.dropTeams([T1]);
      expect(ids(replica, "team")).toEqual([T2]);
      expect(ids(replica, "issue")).toEqual(["c"]);
      expect(ids(replica, "issue_label")).toEqual([]);
    });

    it("keeps a cross-team relation while one of its issues is still visible", () => {
      const { replica } = aReplicaWithTwoTeams();
      replica.dropTeams([T1]);
      expect(ids(replica, "issue_relation")).toEqual(["r-ac"]);
      replica.dropTeams([T2]);
      expect(ids(replica, "issue_relation")).toEqual([]);
    });

    it("adds a team from a partial bootstrap without touching the others", () => {
      const { replica } = aReplicaWithTwoTeams();
      replica.loadSnapshot(
        [
          line("team", { id: "team-3" }),
          line("issue", anIssue("d", "team-3")),
          line("issue_relation", {
            id: "r-ac",
            issueId: "a",
            relatedIssueId: "c",
            type: "related",
          }),
          meta,
        ],
        ["team-3"],
      );
      expect(ids(replica, "issue")).toEqual(["a", "b", "c", "d"]);
      expect(ids(replica, "issue_relation")).toEqual(["r-ab", "r-ac"]);
    });
  });

  it("ignores updates and deletes of rows it doesn't hold", () => {
    const { replica, writes } = aReplicaWithTwoTeams();
    replica.apply([act("issue", "U", "zzz", { title: "x" }), act("issue_relation", "D", "nope")]);
    expect(writes).toEqual([]);
    expect(ids(replica, "issue")).toEqual(["a", "b", "c"]);
  });

  describe("projects, which span teams", () => {
    it("keeps a project while one of its teams is held, and drops the others with their milestones, updates and reactions", () => {
      const replica = aReplicaWithProjects();
      replica.dropTeams([T1]);
      expect(ids(replica, "project")).toEqual(["p-both"]);
      expect(ids(replica, "project_milestone")).toEqual(["m-both"]);
      expect(ids(replica, "project_update")).toEqual(["u-both"]);
      expect(ids(replica, "project_update_reaction")).toEqual([]);
    });

    it("keeps a dependency while one of its projects is still held", () => {
      const replica = aReplicaWithProjects();
      replica.dropTeams([T1]);
      expect(ids(replica, "project_dependency")).toEqual(["d"]);
    });

    it("keeps a project's milestones through a team change (D then I in one batch)", () => {
      const replica = aReplicaWithProjects();
      replica.dropTeams([T1]);
      replica.apply([
        act("project", "D", "p-both"),
        act("project", "I", "p-both", { teamIds: [T2], name: "moved" }),
      ]);
      expect(ids(replica, "project_milestone")).toEqual(["m-both"]);
    });

    it("drops a deleted project's milestones, updates and dependencies", () => {
      const replica = aReplicaWithProjects();
      replica.dropTeams([T1]);
      replica.apply([act("project", "D", "p-both")]);
      expect(ids(replica, "project_milestone")).toEqual([]);
      expect(ids(replica, "project_update")).toEqual([]);
      expect(ids(replica, "project_dependency")).toEqual([]);
    });
  });
});
