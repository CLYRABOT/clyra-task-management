import { schema } from "@clyra/db";
import { newId } from "@clyra/domain";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  aSyncServer,
  type Client,
  createIssueOp,
  idsOf,
  type SyncServer,
  type Workspace,
} from "./sync-server.ts";

const url = process.env.DATABASE_URL ?? "";

/** What `/sync/mutate` lets each person change, and how it treats bad or replayed requests. */
describe.skipIf(!url)("Sync: who may change what", () => {
  let sync: SyncServer;
  let acme: Workspace;
  let owner: Client;
  let member: Client;
  let outsider: Client;
  let publicTeam = "";
  let privateTeam = "";
  let privateIssue = "";
  let otherWorkspace: Workspace;
  let otherTeam = "";
  let otherIssue = "";

  const issueTitles = async (who: Client) =>
    (await who.bootstrap()).rows
      .filter((r) => r.m === "issue")
      .map((r) => (r.d as { title: string }).title);

  beforeAll(async () => {
    sync = await aSyncServer(url);
    acme = await sync.aWorkspace("Acme");
    owner = acme.as(acme.owner);
    member = acme.as(await acme.aPerson("Member"));
    outsider = acme.as(await sync.anOutsider());
    publicTeam = await acme.aTeam("Public", "PUB");
    privateTeam = await acme.aTeam("Secret", "SEC", { private: true });
    privateIssue = await acme.anIssue(privateTeam, "Classified");
    otherWorkspace = await sync.aWorkspace("Other");
    otherTeam = await otherWorkspace.aTeam("Theirs", "OTH");
    otherIssue = await otherWorkspace.anIssue(otherTeam, "Theirs");
  });

  afterAll(() => sync.stop());

  describe("malformed requests are refused before any command runs", () => {
    const post = (body: unknown) =>
      owner.request("/sync/mutate", { method: "POST", body: JSON.stringify(body) });
    const oneTransaction = (ops: unknown[]) => ({
      workspaceId: acme.id,
      transactions: [{ clientTxId: newId(), ops }],
    });

    it("refuses a body that isn't JSON", async () => {
      const res = await owner.request("/sync/mutate", { method: "POST", body: "{not json" });
      expect(res.status).toBe(400);
    });

    it("refuses a request without transactions, or a transaction without ops", async () => {
      expect((await post({ workspaceId: acme.id, transactions: [] })).status).toBe(400);
      expect((await post(oneTransaction([]))).status).toBe(400);
    });

    it("refuses an unknown op and an id that isn't a UUID", async () => {
      expect((await post(oneTransaction([{ op: "drop", model: "issue" }]))).status).toBe(400);
      expect(
        (await post(oneTransaction([{ op: "update", model: "issue", id: "1 OR 1=1" }]))).status,
      ).toBe(400);
    });

    it("refuses more than 100 ops in one transaction", async () => {
      const ops = Array.from({ length: 101 }, () => createIssueOp(publicTeam, "x"));
      expect((await post(oneTransaction(ops))).status).toBe(400);
    });
  });

  it("refuses an allowed op on a model that has no command for it", async () => {
    const result = await owner.mutate([{ op: "delete", model: "workspace", id: acme.id }]);
    expect(result).toMatchObject({ ok: false, code: "validation" });
  });

  describe("workspaces and private teams", () => {
    it("answers someone outside the workspace as if it didn't exist", async () => {
      expect(await outsider.mutate([createIssueOp(publicTeam, "nope")])).toMatchObject({
        ok: false,
        code: "not_found",
      });
    });

    it("answers a member of one workspace acting on another as if it didn't exist", async () => {
      const intoOther = sync.client(acme.owner, otherWorkspace.id);
      expect(await intoOther.mutate([createIssueOp(otherTeam, "nope")])).toMatchObject({
        ok: false,
        code: "not_found",
      });
    });

    it("can't reach another workspace's teams or issues through one's own workspace", async () => {
      // When Acme's owner sends the other workspace's ids with Acme's workspace id
      expect((await owner.mutate([createIssueOp(otherTeam, "cross")])).ok).toBe(false);
      const rename = { op: "update", model: "issue", id: otherIssue, data: { title: "x" } };
      expect((await owner.mutate([rename])).ok).toBe(false);
      expect((await owner.mutate([{ op: "delete", model: "issue", id: otherIssue }])).ok).toBe(
        false,
      );
      // Then their issue is untouched
      const [still] = await sync.db
        .select({ title: schema.issue.title, deletedAt: schema.issue.deletedAt })
        .from(schema.issue)
        .where(eq(schema.issue.id, otherIssue));
      expect(still).toEqual({ title: "Theirs", deletedAt: null });
    });

    it("doesn't let a member create issues in a private team they're not on", async () => {
      expect(await member.mutate([createIssueOp(privateTeam, "sneak")])).toMatchObject({
        ok: false,
        code: "not_found",
      });
    });

    it("doesn't let a member edit a private team's issue, nor tell them it exists", async () => {
      const edit = await member.mutate([
        { op: "update", model: "issue", id: privateIssue, data: { title: "pwned" } },
      ]);
      expect(edit).toMatchObject({ ok: false, code: "not_found" });
    });
  });

  describe("transactions", () => {
    it("rolls back the whole transaction when one of its ops is refused", async () => {
      // Given a transaction whose second op targets a private team the member isn't on
      const first = newId();
      const result = await member.mutate([
        createIssueOp(publicTeam, "first", first),
        createIssueOp(privateTeam, "second"),
      ]);
      expect(result.ok).toBe(false);
      // Then the first op's issue wasn't kept either
      expect(idsOf((await owner.bootstrap()).rows, "issue")).not.toContain(first);
    });

    it("doesn't let one person replay or claim another's transaction id", async () => {
      const clientTxId = newId();
      expect((await owner.mutate([createIssueOp(publicTeam, "mine")], clientTxId)).ok).toBe(true);
      const replay = await member.mutate([createIssueOp(publicTeam, "theirs")], clientTxId);
      expect(replay).toMatchObject({ ok: false, code: "conflict" });
      expect(await issueTitles(owner)).not.toContain("theirs");
    });

    it("lets a corrected retry of a refused transaction apply under the same id", async () => {
      const clientTxId = newId();
      const id = newId();
      // An empty title is refused…
      expect((await owner.mutate([createIssueOp(publicTeam, "", id)], clientTxId)).ok).toBe(false);
      // …so the transaction isn't recorded as done, and the fixed one goes through
      expect((await owner.mutate([createIssueOp(publicTeam, "fixed", id)], clientTxId)).ok).toBe(
        true,
      );
    });
  });

  describe("reminders are personal", () => {
    const inAnHour = () => new Date(Date.now() + 3_600_000).toISOString();

    /** Someone with a reminder about a public issue they created. */
    async function aPersonWithAReminder(name: string) {
      const person = acme.as(await acme.aPerson(name));
      const issueId = newId();
      expect((await person.mutate([createIssueOp(publicTeam, "remind me", issueId)])).ok).toBe(
        true,
      );
      const reminder = newId();
      const set = await person.mutate([
        {
          op: "create",
          model: "reminder",
          data: { id: reminder, target: { kind: "issue", issueId }, remindAt: inAnHour() },
        },
      ]);
      expect(set.ok).toBe(true);
      return { person, reminder };
    }

    const remindersOf = async (who: Client) => idsOf((await who.bootstrap()).rows, "reminder");

    it("syncs a reminder only to the person who set it", async () => {
      const { person, reminder } = await aPersonWithAReminder("Rhea");
      expect(await remindersOf(person)).toEqual([reminder]);
      expect(await remindersOf(owner)).not.toContain(reminder);
    });

    it("doesn't let anyone else move a reminder", async () => {
      const { reminder } = await aPersonWithAReminder("Rafe");
      const later = new Date(Date.now() + 7_200_000).toISOString();
      expect(
        await owner.mutate([
          { op: "update", model: "reminder", id: reminder, data: { remindAt: later } },
        ]),
      ).toMatchObject({ ok: false, code: "not_found" });
    });

    it("leaves a reminder in place when someone else cancels it", async () => {
      const { person, reminder } = await aPersonWithAReminder("Remy");
      expect((await owner.mutate([{ op: "delete", model: "reminder", id: reminder }])).ok).toBe(
        true,
      );
      expect(await remindersOf(person)).toEqual([reminder]);
    });

    it("lets the person who set a reminder cancel it", async () => {
      const { person, reminder } = await aPersonWithAReminder("Ruth");
      expect((await person.mutate([{ op: "delete", model: "reminder", id: reminder }])).ok).toBe(
        true,
      );
      expect(await remindersOf(person)).toEqual([]);
    });

    it("refuses a reminder about an issue the person can't see", async () => {
      const set = await member.mutate([
        {
          op: "create",
          model: "reminder",
          data: {
            id: newId(),
            target: { kind: "issue", issueId: privateIssue },
            remindAt: inAnHour(),
          },
        },
      ]);
      expect(set).toMatchObject({ ok: false, code: "not_found" });
    });
  });
});
