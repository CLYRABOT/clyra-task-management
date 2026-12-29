import { addTeamMember, removeTeamMember } from "@clyra/commands";
import { type BootstrapLine, newId, SYNC_SCHEMA_VERSION } from "@clyra/domain";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  aSyncServer,
  type Client,
  createIssueOp,
  type SyncServer,
  type Workspace,
} from "./sync-server.ts";

const url = process.env.DATABASE_URL ?? "";

/** Bootstrap snapshots, mutations streamed to every client, and team access changing live. */
describe.skipIf(!url)("Sync: snapshots and live updates", () => {
  let sync: SyncServer;
  let acme: Workspace;
  let owner: Client;
  let eng = "";
  let ops = "";

  beforeAll(async () => {
    sync = await aSyncServer(url);
    acme = await sync.aWorkspace("Acme");
    owner = acme.as(acme.owner);
    eng = await acme.aTeam("Engineering", "ENG");
    ops = await acme.aTeam("Ops", "OPS");
  });

  afterAll(() => sync.stop());

  describe("bootstrap", () => {
    it("ends the snapshot with a meta line that carries the schema version", async () => {
      const { lines } = await owner.bootstrap();
      const last = lines.at(-1);
      expect(last && "meta" in last && last.meta.schemaVersion).toBe(SYNC_SCHEMA_VERSION);
    });

    it("gives a new workspace's people, teams, team members and workflow states", async () => {
      const fresh = await sync.aWorkspace("Fresh");
      await fresh.aTeam("Engineering", "ENG");
      const { rows } = await fresh.as(fresh.owner).bootstrap();
      expect(new Set(rows.map((r) => r.m))).toEqual(
        new Set(["user", "team", "team_member", "workflow_state"]),
      );
    });
  });

  describe("mutations", () => {
    it("streams a change to connected clients, tagged with its client transaction id", async () => {
      const watcher = await owner.watch();
      const clientTxId = newId();
      const result = await owner.mutate([createIssueOp(eng, "Realtime works")], clientTxId);
      expect(result.ok).toBe(true);
      const delta = await watcher.next(
        (m) =>
          m.t === "delta" &&
          m.actions.some((a) => a.model === "issue" && a.clientTxId === clientTxId),
      );
      expect(delta.t === "delta" && delta.lastSyncId).toBeGreaterThanOrEqual(
        result.ok ? result.syncId : 0,
      );
    });

    it("answers a retried transaction with its first result", async () => {
      const clientTxId = newId();
      const op = createIssueOp(eng, "Sent twice");
      const first = await owner.mutate([op], clientTxId);
      expect(first.ok).toBe(true);
      expect(await owner.mutate([op], clientTxId)).toEqual(first);
    });

    it("reports why a transaction was refused, naming the field", async () => {
      const result = await owner.mutate([createIssueOp(eng, "ok"), createIssueOp(eng, "")]);
      expect(result).toMatchObject({ ok: false, code: "validation", field: "title" });
    });
  });

  describe("team access changing live", () => {
    const teamGroups = (meta: Extract<BootstrapLine, { meta: unknown }>) =>
      meta.meta.groups.filter((g) => g.startsWith("team:"));

    it("streams no issues of teams a guest hasn't joined", async () => {
      const guest = acme.as(await acme.aPerson("Gina", "guest"));
      const { meta } = await guest.bootstrap();
      expect(teamGroups(meta)).toEqual([]);
      const live = guest.connect(meta.meta.lastSyncId);
      await live.opened;
      // When an issue is created in Engineering, the guest's next delta doesn't carry it
      await acme.anIssue(eng, "hidden from guest");
      await live.next((m) => m.t === "delta");
      expect(live.actions().some((a) => a.model === "issue")).toBe(false);
    });

    it("adds a team live when a guest joins it, with its issues from then on", async () => {
      // Given a guest watching, and an issue in each team
      const guestId = await acme.aPerson("Gus", "guest");
      const guest = acme.as(guestId);
      await acme.anIssue(eng, "eng issue");
      await acme.anIssue(ops, "ops issue");
      const live = await guest.watch();
      // When they join Engineering
      await addTeamMember(acme.ownerCtx, acme.id, eng, { principalId: guestId });
      // Then the team's group is added, a partial bootstrap brings only its issues…
      expect(await live.next((m) => m.t === "groups")).toMatchObject({
        t: "groups",
        added: [`team:${eng}`],
        removed: [],
      });
      const { rows } = await guest.bootstrap([eng]);
      const issueTeams = rows
        .filter((r) => r.m === "issue")
        .map((r) => (r.d as { teamId: string }).teamId);
      expect(issueTeams).toContain(eng);
      expect(issueTeams).not.toContain(ops);
      // …and new issues in it arrive live
      const clientTxId = newId();
      await owner.mutate([createIssueOp(eng, "now visible")], clientTxId);
      await live.next((m) => m.t === "delta" && m.actions.some((a) => a.clientTxId === clientTxId));
    });

    it("removes a team live when a guest leaves it", async () => {
      const guestId = await acme.aPerson("Gwen", "guest");
      await addTeamMember(acme.ownerCtx, acme.id, eng, { principalId: guestId });
      const live = await acme.as(guestId).watch();
      await removeTeamMember(acme.ownerCtx, acme.id, eng, { principalId: guestId });
      expect(await live.next((m) => m.t === "groups" && m.removed.length > 0)).toMatchObject({
        removed: [`team:${eng}`],
      });
    });
  });

  describe("projects", () => {
    let projectId = "";

    beforeAll(async () => {
      // An Engineering project with an update and a reaction to it
      projectId = newId();
      const updateId = newId();
      const body = {
        type: "doc",
        content: [{ type: "paragraph", content: [{ type: "text", text: "Hi" }] }],
      };
      const result = await owner.mutate([
        {
          op: "create",
          model: "project",
          data: { id: projectId, name: `P ${sync.tag}`, teamIds: [eng] },
        },
        {
          op: "create",
          model: "project_update",
          data: { id: updateId, projectId, health: "at_risk", body },
        },
        {
          op: "create",
          model: "project_update_reaction",
          data: { id: newId(), updateId, emoji: "👍" },
        },
      ]);
      if (!result.ok) throw new Error(`project was not created: ${result.code}`);
    });

    const historyKinds = async (who: Client) =>
      (await who.batch(`model=project_history&projectId=${projectId}`)).lines.map(
        (l) => (l.d as { kind: string }).kind,
      );

    it("sends a project's updates and their reactions in the bootstrap", async () => {
      const models = (await owner.bootstrap()).rows.map((r) => r.m);
      expect(models).toContain("project_update");
      expect(models).toContain("project_update_reaction");
    });

    it("leaves a project's updates out of a partial bootstrap of a team outside it", async () => {
      const { rows } = await owner.bootstrap([ops]);
      expect(rows.some((r) => r.m === "project_update")).toBe(false);
    });

    it("gives a project's history to the people who can see the project", async () => {
      expect(await historyKinds(owner)).toEqual(["created"]);
    });

    it("gives no project history to a guest who isn't on any of its teams", async () => {
      const guest = acme.as(await acme.aPerson("Gail", "guest"));
      expect(await historyKinds(guest)).toEqual([]);
    });
  });
});
