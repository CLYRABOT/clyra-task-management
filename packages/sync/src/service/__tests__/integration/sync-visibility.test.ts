import { newId } from "@clyra/domain";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { aSyncServer, type Client, idsOf, type SyncServer, type Workspace } from "./sync-server.ts";

const url = process.env.DATABASE_URL ?? "";

/**
 * What bootstrap, batches and live deltas reveal to members of private teams, guests, outsiders
 * and other workspaces.
 */
describe.skipIf(!url)("Sync: who sees what", () => {
  let sync: SyncServer;
  let acme: Workspace;
  let owner: Client;
  let member: Client;
  let guest: Client;
  let outsider: Client;
  let publicTeam = "";
  let privateTeam = "";
  let privateIssue = "";
  let otherWorkspace: Workspace;
  let otherTeam = "";
  let otherIssue = "";

  beforeAll(async () => {
    sync = await aSyncServer(url);
    // Acme: a public team, and a private one with an issue only its members (the owner) may see
    acme = await sync.aWorkspace("Acme");
    owner = acme.as(acme.owner);
    member = acme.as(await acme.aPerson("Member"));
    guest = acme.as(await acme.aPerson("Guest", "guest"));
    outsider = acme.as(await sync.anOutsider());
    publicTeam = await acme.aTeam("Public", "PUB");
    privateTeam = await acme.aTeam("Secret", "SEC", { private: true });
    privateIssue = await acme.anIssue(privateTeam, "Classified");
    // Another workspace, which Acme's owner isn't part of
    otherWorkspace = await sync.aWorkspace("Other");
    otherTeam = await otherWorkspace.aTeam("Theirs", "OTH");
    otherIssue = await otherWorkspace.anIssue(otherTeam, "Theirs");
  });

  afterAll(() => sync.stop());

  describe("bootstrap", () => {
    it("gives a private team and its issues to the people on it", async () => {
      const { rows } = await owner.bootstrap();
      expect(idsOf(rows, "team")).toEqual(expect.arrayContaining([publicTeam, privateTeam]));
      expect(idsOf(rows, "issue")).toContain(privateIssue);
    });

    it("hides a private team, its issues and its sync group from members who aren't on it", async () => {
      const { rows, meta } = await member.bootstrap();
      expect(idsOf(rows, "team")).toContain(publicTeam);
      expect(idsOf(rows, "team")).not.toContain(privateTeam);
      expect(idsOf(rows, "issue")).not.toContain(privateIssue);
      expect(meta.meta.groups).not.toContain(`team:${privateTeam}`);
      expect(rows.some((r) => (r.d as { teamId?: string }).teamId === privateTeam)).toBe(false);
    });

    it("ignores a hidden team asked for by name in a partial bootstrap", async () => {
      const { rows } = await member.bootstrap([privateTeam]);
      expect(rows).toEqual([]);
    });

    it("gives a guest no teams they haven't joined, not even public ones", async () => {
      const { rows } = await guest.bootstrap();
      expect(idsOf(rows, "team")).toEqual([]);
    });

    it("keeps initiatives and the workspace-members group from guests", async () => {
      const { rows, meta } = await guest.bootstrap();
      expect(rows.some((r) => r.m === "initiative")).toBe(false);
      expect(meta.meta.groups).not.toContain(`wsm:${acme.id}`);
    });

    it("never sends people's email addresses", async () => {
      const { rows } = await member.bootstrap();
      const users = rows.filter((r) => r.m === "user");
      // Owner, member and guest at least
      expect(users.length).toBeGreaterThanOrEqual(3);
      for (const u of users) expect(u.d).not.toHaveProperty("email");
      expect(JSON.stringify(rows)).not.toContain("@example.com");
    });

    it("answers someone outside the workspace as if it didn't exist", async () => {
      expect((await outsider.request(`/sync/bootstrap?workspaceId=${acme.id}`)).status).toBe(404);
      // Acme's owner is an outsider to the other workspace
      expect((await owner.request(`/sync/bootstrap?workspaceId=${otherWorkspace.id}`)).status).toBe(
        404,
      );
    });

    it("refuses a malformed workspace id", async () => {
      const res = await owner.request("/sync/bootstrap?workspaceId=nope");
      expect(res.status).toBeGreaterThanOrEqual(400);
    });

    it("refuses a request nobody is signed in for", async () => {
      const anonymous = acme.as("");
      expect((await anonymous.request(`/sync/bootstrap?workspaceId=${acme.id}`)).status).toBe(401);
    });
  });

  describe("batch", () => {
    it("returns an issue's history only to people who can see the issue", async () => {
      const query = `model=issue_history&issueId=${privateIssue}`;
      expect((await owner.batch(query)).lines).not.toEqual([]);
      expect((await member.batch(query)).lines).toEqual([]);
    });

    it("returns no closed issues of a private team to members who aren't on it", async () => {
      expect((await member.batch(`model=closed_issues&teamId=${privateTeam}`)).lines).toEqual([]);
    });

    it("returns nothing of another workspace's teams or issues", async () => {
      expect((await owner.batch(`model=closed_issues&teamId=${otherTeam}`)).lines).toEqual([]);
      expect((await owner.batch(`model=issue_history&issueId=${otherIssue}`)).lines).toEqual([]);
    });

    it("returns nothing for a model it doesn't serve in batches", async () => {
      expect(await owner.batch("model=user")).toEqual({ status: 200, lines: [] });
    });

    it("refuses someone outside the workspace", async () => {
      expect((await outsider.batch(`model=closed_issues&teamId=${publicTeam}`)).status).toBe(404);
    });
  });

  describe("live deltas", () => {
    it("doesn't push a private team's issues to members who aren't on it", async () => {
      // Given the owner and a member watching
      const ownerLive = await owner.watch();
      const memberLive = await member.watch();
      // When an issue is created in the private team, then one in the public team
      const hidden = await acme.anIssue(privateTeam, "hidden");
      const visible = await acme.anIssue(publicTeam, "visible");
      await ownerLive.until(() => ownerLive.actions().some((a) => a.modelId === visible));
      await memberLive.until(() => memberLive.actions().some((a) => a.modelId === visible));
      // Then only the owner heard of the private one
      expect(ownerLive.actions().some((a) => a.modelId === hidden)).toBe(true);
      expect(memberLive.actions().some((a) => a.modelId === hidden)).toBe(false);
    });

    // Guests join `ws:` too, so team rows must not go there: bootstrap withholds public teams.
    it("doesn't push changes to teams a guest can't see", async () => {
      const ownerLive = await owner.watch();
      const guestLive = await guest.watch();
      // When the public team changes, followed by a workspace-wide change the guest does receive
      const edit = await owner.mutate([
        { op: "update", model: "team", id: publicTeam, data: { description: "x" } },
      ]);
      expect(edit.ok).toBe(true);
      const label = newId();
      const create = await owner.mutate([
        {
          op: "create",
          model: "label",
          data: { id: label, teamId: null, name: `L${sync.tag}`, color: "#ff0000" },
        },
      ]);
      expect(create.ok).toBe(true);
      await ownerLive.until(() => ownerLive.actions().some((a) => a.modelId === label));
      await guestLive.until(() => guestLive.actions().some((a) => a.modelId === label));
      // Then the team change reached the owner, and the guest has caught up without it
      expect(ownerLive.actions().some((a) => a.model === "team" && a.modelId === publicTeam)).toBe(
        true,
      );
      expect(guestLive.actions().filter((a) => a.model === "team")).toEqual([]);
    });
  });
});
