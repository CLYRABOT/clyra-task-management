import { createDb, runMigrations, schema } from "@clyra/db";
import { newId } from "@clyra/domain";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  acceptInvitation,
  createDocument,
  createIssue,
  createTeam,
  createWorkspace,
  inviteMembers,
  searchWorkspace,
} from "../../../index.ts";

const url = process.env.DATABASE_URL ?? "";

describe.skipIf(!url)("workspace search", () => {
  const { db, pool } = createDb(url || "postgres://unused");
  const tag = `${Date.now()}${Math.floor(Math.random() * 1e4)}`;
  const as = (principalId: string) => ({ db, principalId });
  let owner = "";
  let member = "";
  let guest = "";
  let ws = "";
  let eng = "";
  let ops = "";
  let secret = "";
  const ids: Record<string, string> = {};

  async function makeUser(name: string) {
    const id = newId();
    const email = `${name}.${tag}@example.com`;
    await db.insert(schema.user).values({ id, name, username: id, email, emailVerified: true });
    await db.insert(schema.principal).values({ id, kind: "user" });
    return { id, email };
  }

  async function join(name: string, role: "member" | "guest") {
    const u = await makeUser(name);
    const res = await inviteMembers(as(owner), ws, { invites: [{ email: u.email, role }] });
    await acceptInvitation(as(u.id), { token: res.tokens[0]?.token ?? "" });
    return u.id;
  }

  async function issue(teamId: string, title: string, description: string | null = null) {
    const id = newId();
    await createIssue(as(owner), ws, {
      id,
      teamId,
      title,
      description,
      stateId: null,
      assigneeId: null,
      priority: 0,
      estimate: null,
      labelIds: [],
      parentId: null,
      dueDate: null,
    } as Parameters<typeof createIssue>[2]);
    return id;
  }

  const titles = async (who: string, q: string, more: Record<string, unknown> = {}) =>
    (await searchWorkspace(as(who), ws, { q, ...more })).issues.map((i) => i.title);

  beforeAll(async () => {
    await runMigrations(url);
    owner = (await makeUser("owner")).id;
    ws =
      (await createWorkspace(as(owner), { name: "Search", urlKey: `srch-${tag}`, logoUrl: null }))
        ?.id ?? "";
    eng = (await createTeam(as(owner), ws, { name: "Eng", key: "ENG" }))?.id ?? "";
    ops = (await createTeam(as(owner), ws, { name: "Ops", key: "OPS" }))?.id ?? "";
    secret = (await createTeam(as(owner), ws, { name: "Secret", key: "SEC" }))?.id ?? "";
    await db.update(schema.team).set({ private: true }).where(eq(schema.team.id, secret));
    member = await join("member", "member");
    guest = await join("guest", "guest");
    await db.insert(schema.teamMember).values({ workspaceId: ws, teamId: ops, principalId: guest });

    ids.login = await issue(eng, "Login page crashes on Safari", "Stack trace in the console");
    ids.sync = await issue(eng, "Sync engine drops deltas");
    ids.archived = await issue(eng, "Old archived login bug");
    ids.ops = await issue(ops, "Rotate database credentials");
    ids.secret = await issue(secret, "Secret login redesign");
    await db
      .update(schema.issue)
      .set({ archivedAt: new Date() })
      .where(eq(schema.issue.id, ids.archived ?? ""));
    await db.insert(schema.comment).values({
      id: newId(),
      workspaceId: ws,
      issueId: ids.sync,
      userId: owner,
      body: {},
      bodyMarkdown: "Seen with the websocket reconnect too",
    });
  });

  afterAll(async () => {
    await pool.end();
  });

  it("finds by title words, prefixes, description and comments", async () => {
    expect(await titles(member, "login")).toEqual(["Login page crashes on Safari"]);
    expect(await titles(member, "cras saf")).toEqual(["Login page crashes on Safari"]);
    expect(await titles(member, "console")).toEqual(["Login page crashes on Safari"]);
    const viaComment = await searchWorkspace(as(member), ws, { q: "websocket" });
    expect(viaComment.issues[0]).toMatchObject({
      title: "Sync engine drops deltas",
      matchedIn: "comment",
    });
  });

  it("matches quoted phrases exactly", async () => {
    expect(await titles(member, '"page crashes"')).toEqual(["Login page crashes on Safari"]);
    expect(await titles(member, '"crashes page"')).toEqual([]);
  });

  it("finds identifiers in both forms, and archived issues by exact id only", async () => {
    const [login] = await searchWorkspace(as(member), ws, { q: "login" }).then((r) => r.issues);
    const number = login?.identifier.split("-")[1];
    expect(await titles(member, `eng${number}`)).toEqual(["Login page crashes on Safari"]);
    const archived = await db
      .select({ number: schema.issue.number })
      .from(schema.issue)
      .where(eq(schema.issue.id, ids.archived ?? ""));
    expect(await titles(member, `ENG-${archived[0]?.number}`)).toEqual(["Old archived login bug"]);
    expect(await titles(member, "archived")).toEqual([]);
    expect(await titles(member, "archived", { includeArchived: true })).toEqual([
      "Old archived login bug",
    ]);
  });

  it("finds documents by title and body, only the ones the searcher can open", async () => {
    const shared = newId();
    const mine = newId();
    await createDocument(as(owner), ws, {
      id: shared,
      title: "Roadmap notes",
      place: { container: "team", teamId: eng },
    });
    await createDocument(as(owner), ws, { id: mine, title: "Private diary" });
    await db
      .update(schema.document)
      .set({ contentMd: "The roadmap mentions kiwifruit" })
      .where(eq(schema.document.id, mine));
    const docs = async (who: string, q: string) =>
      (await searchWorkspace(as(who), ws, { q })).documents.map((d) => [d.title, d.matchedIn]);
    expect(await docs(member, "roadmap")).toEqual([["Roadmap notes", "title"]]);
    expect(await docs(owner, "roadmap")).toEqual([
      ["Roadmap notes", "title"],
      ["Private diary", "content"],
    ]);
    expect(await docs(member, "kiwifruit")).toEqual([]);
    expect(await docs(guest, "roadmap")).toEqual([]);
  });

  it("never shows a private team's issues to non-members, nor other teams to guests", async () => {
    expect(await titles(member, "secret")).toEqual([]);
    // The owner created the private team, so they're in it.
    expect(await titles(owner, "secret")).toEqual(["Secret login redesign"]);
    expect(await titles(guest, "login")).toEqual([]);
    expect(await titles(guest, "rotate")).toEqual(["Rotate database credentials"]);
  });
});
