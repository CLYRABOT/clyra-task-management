import { createDb, runMigrations, schema } from "@clyra/db";
import { newId } from "@clyra/domain";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDocument, searchWorkspace } from "../../../index.ts";
import { aWorld, type Person, type World } from "../../../testing/index.ts";

const url = process.env.DATABASE_URL ?? "";

describe.skipIf(!url)("Workspace search", () => {
  const { db, pool } = createDb(url || "postgres://unused");
  let world: World;
  let owner: Person;
  let member: Person;
  /** A guest who was added to the Ops team only. */
  let opsGuest: Person;
  let engId = "";
  let opsId = "";
  let loginNumber = 0;
  let archivedNumber = 0;

  const search = (who: Person, q: string, more: { includeArchived?: boolean } = {}) =>
    searchWorkspace(who.as, world.workspaceId, { q, ...more });
  const titles = async (who: Person, q: string, more: { includeArchived?: boolean } = {}) =>
    (await search(who, q, more)).issues.map((i) => i.title);

  beforeAll(async () => {
    await runMigrations(url);
    world = await aWorld(db, "Search");
    owner = world.owner;
    member = await world.aPerson("Member", "member");
    opsGuest = await world.aPerson("Guest", "guest");
    engId = (await world.aTeam("Eng", "ENG")).id;
    opsId = (await world.aTeam("Ops", "OPS")).id;
    // The owner creates the private team, so only they are in it.
    const secretId = (await world.aTeam("Secret", "SEC")).id;
    await db.update(schema.team).set({ private: true }).where(eq(schema.team.id, secretId));
    await db
      .insert(schema.teamMember)
      .values({ workspaceId: world.workspaceId, teamId: opsId, principalId: opsGuest.id });

    const login = await world.anIssue(engId, {
      title: "Login page crashes on Safari",
      description: "Stack trace in the console",
    });
    loginNumber = login.number;
    const sync = await world.anIssue(engId, { title: "Sync engine drops deltas" });
    const archived = await world.anIssue(engId, { title: "Old archived login bug" });
    archivedNumber = archived.number;
    await world.anIssue(opsId, { title: "Rotate database credentials" });
    await world.anIssue(secretId, { title: "Secret login redesign" });
    await db
      .update(schema.issue)
      .set({ archivedAt: new Date() })
      .where(eq(schema.issue.id, archived.id));
    await db.insert(schema.comment).values({
      id: newId(),
      workspaceId: world.workspaceId,
      issueId: sync.id,
      userId: owner.id,
      body: {},
      bodyMarkdown: "Seen with the websocket reconnect too",
    });
  });
  afterAll(() => pool.end());

  describe("finding issues by text", () => {
    it("finds an issue by a word of its title", async () => {
      expect(await titles(member, "login")).toEqual(["Login page crashes on Safari"]);
    });

    it("finds an issue by the beginnings of words", async () => {
      expect(await titles(member, "cras saf")).toEqual(["Login page crashes on Safari"]);
    });

    it("finds an issue by its description", async () => {
      expect(await titles(member, "console")).toEqual(["Login page crashes on Safari"]);
    });

    it("finds an issue by its comments, and says the match was in a comment", async () => {
      const { issues } = await search(member, "websocket");
      expect(issues[0]).toMatchObject({ title: "Sync engine drops deltas", matchedIn: "comment" });
    });

    it("matches a quoted phrase only in that word order", async () => {
      expect(await titles(member, '"page crashes"')).toEqual(["Login page crashes on Safari"]);
      expect(await titles(member, '"crashes page"')).toEqual([]);
    });
  });

  describe("finding issues by identifier", () => {
    it("accepts an identifier without its dash, in lower case", async () => {
      expect(await titles(member, `eng${loginNumber}`)).toEqual(["Login page crashes on Safari"]);
    });

    it("finds an archived issue by its exact identifier", async () => {
      expect(await titles(member, `ENG-${archivedNumber}`)).toEqual(["Old archived login bug"]);
    });
  });

  describe("archived issues", () => {
    it("leaves archived issues out of text matches", async () => {
      expect(await titles(member, "archived")).toEqual([]);
    });

    it("includes archived issues when asked", async () => {
      expect(await titles(member, "archived", { includeArchived: true })).toEqual([
        "Old archived login bug",
      ]);
    });
  });

  describe("documents", () => {
    const docs = async (who: Person, q: string) =>
      (await search(who, q)).documents.map((d) => [d.title, d.matchedIn]);

    beforeAll(async () => {
      await createDocument(owner.as, world.workspaceId, {
        id: newId(),
        title: "Roadmap notes",
        place: { container: "team", teamId: engId },
      });
      // A document with no place is the owner's own.
      const diary = newId();
      await createDocument(owner.as, world.workspaceId, { id: diary, title: "Private diary" });
      await db
        .update(schema.document)
        .set({ contentMd: "The roadmap mentions kiwifruit" })
        .where(eq(schema.document.id, diary));
    });

    it("finds a team document by its title for a member", async () => {
      expect(await docs(member, "roadmap")).toEqual([["Roadmap notes", "title"]]);
    });

    it("finds your own private document by its content", async () => {
      expect(await docs(owner, "roadmap")).toEqual([
        ["Roadmap notes", "title"],
        ["Private diary", "content"],
      ]);
    });

    it("never shows someone else's private document", async () => {
      expect(await docs(member, "kiwifruit")).toEqual([]);
    });

    it("never shows a guest the documents of a team they're not in", async () => {
      expect(await docs(opsGuest, "roadmap")).toEqual([]);
    });
  });

  describe("visibility", () => {
    it("hides a private team's issues from members who aren't in it", async () => {
      expect(await titles(member, "secret")).toEqual([]);
    });

    it("shows a private team's issues to its members", async () => {
      expect(await titles(owner, "secret")).toEqual(["Secret login redesign"]);
    });

    it("hides from a guest the issues of teams they're not in", async () => {
      expect(await titles(opsGuest, "login")).toEqual([]);
    });

    it("shows a guest the issues of their own team", async () => {
      expect(await titles(opsGuest, "rotate")).toEqual(["Rotate database credentials"]);
    });
  });
});
