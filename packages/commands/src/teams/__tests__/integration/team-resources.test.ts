import { createDb, runMigrations, schema } from "@clyra/db";
import { newId } from "@clyra/domain";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  acceptInvitation,
  CommandError,
  createIssue,
  createProject,
  createTeam,
  createWorkspace,
  inviteMembers,
  pinTeamResource,
  unpinTeamResource,
  updateTeam,
} from "../../../index.ts";

const url = process.env.DATABASE_URL ?? "";

describe.skipIf(!url)("team home: description and pinned resources (T14)", () => {
  const { db, pool } = createDb(url || "postgres://unused");
  const tag = `${Date.now()}${Math.floor(Math.random() * 1e4)}`;
  const as = (principalId: string) => ({ db, principalId });
  const code = (p: Promise<unknown>) =>
    p.then(
      () => "ok",
      (e: unknown) => (e instanceof CommandError ? e.code : String(e)),
    );
  let owner = "";
  let guest = "";
  let ws = "";
  let team = "";
  let other = "";

  async function makeUser(name: string) {
    const id = newId();
    const email = `${name}.${tag}@example.com`;
    await db.insert(schema.user).values({ id, name, username: id, email, emailVerified: true });
    await db.insert(schema.principal).values({ id, kind: "user" });
    return { id, email };
  }

  const newIssue = (teamId: string, title: string) =>
    createIssue(as(owner), ws, {
      id: newId(),
      teamId,
      title,
      description: null,
      stateId: null,
      assigneeId: null,
      priority: 0,
      estimate: null,
      labelIds: [],
      parentId: null,
      dueDate: null,
    });

  beforeAll(async () => {
    await runMigrations(url);
    owner = (await makeUser("owner")).id;
    ws =
      (await createWorkspace(as(owner), { name: "Home", urlKey: `th-${tag}`, logoUrl: null }))
        ?.id ?? "";
    team = (await createTeam(as(owner), ws, { name: "Eng", key: "ENG" }))?.id ?? "";
    other = (await createTeam(as(owner), ws, { name: "Ops", key: "OPS" }))?.id ?? "";
    const g = await makeUser("guest");
    const res = await inviteMembers(as(owner), ws, {
      invites: [{ email: g.email, role: "guest" }],
    });
    await acceptInvitation(as(g.id), { token: res.tokens[0]?.token ?? "" });
    guest = g.id;
  });

  afterAll(async () => {
    await pool.end();
  });

  it("stores a trimmed description and clears an empty one", async () => {
    const saved = await updateTeam(as(owner), ws, team, { description: "  Builds the API  " });
    expect(saved?.description).toBe("Builds the API");
    expect((await updateTeam(as(owner), ws, team, { description: "" }))?.description).toBeNull();
  });

  it("pins links, the team's issues and its projects, and syncs them to the team", async () => {
    const link = await pinTeamResource(as(owner), ws, team, {
      kind: "link",
      url: "docs.example.com/runbook",
      title: "Runbook",
    });
    expect(link).toMatchObject({ kind: "link", url: "https://docs.example.com/runbook" });
    const issue = await newIssue(team, "Pin me");
    const pinned = await pinTeamResource(as(owner), ws, team, {
      kind: "issue",
      targetId: issue?.id ?? "",
    });
    expect(pinned.sortOrder).toBe(link.sortOrder + 1);
    expect(
      await code(
        pinTeamResource(as(owner), ws, team, { kind: "issue", targetId: issue?.id ?? "" }),
      ),
    ).toBe("conflict");
    const project = await createProject(as(owner), ws, {
      id: newId(),
      name: "Launch",
      teamIds: [team],
    });
    expect(
      await code(
        pinTeamResource(as(owner), ws, team, { kind: "project", targetId: project?.id ?? "" }),
      ),
    ).toBe("ok");
    const actions = await db
      .select()
      .from(schema.syncAction)
      .where(and(eq(schema.syncAction.workspaceId, ws), eq(schema.syncAction.modelId, link.id)));
    expect(actions[0]?.syncGroups).toEqual([`team:${team}`]);
  });

  it("refuses another team's issues and projects, bad links, and guests", async () => {
    const foreign = await newIssue(other, "Not ours");
    expect(
      await code(
        pinTeamResource(as(owner), ws, team, { kind: "issue", targetId: foreign?.id ?? "" }),
      ),
    ).toBe("validation");
    const elsewhere = await createProject(as(owner), ws, {
      id: newId(),
      name: "Theirs",
      teamIds: [other],
    });
    expect(
      await code(
        pinTeamResource(as(owner), ws, team, { kind: "project", targetId: elsewhere?.id ?? "" }),
      ),
    ).toBe("validation");
    expect(
      await code(
        pinTeamResource(as(owner), ws, team, { kind: "link", url: "javascript:alert(1)" }),
      ),
    ).toBe("validation");
    expect(
      await code(pinTeamResource(as(guest), ws, team, { kind: "link", url: "https://x.dev" })),
    ).not.toBe("ok");
  });

  it("unpins, and only within the team that holds the pin", async () => {
    const link = await pinTeamResource(as(owner), ws, team, { kind: "link", url: "https://a.dev" });
    expect(await code(unpinTeamResource(as(owner), ws, other, link.id))).toBe("not_found");
    expect(await code(unpinTeamResource(as(owner), ws, team, link.id))).toBe("ok");
    const left = await db
      .select()
      .from(schema.teamResource)
      .where(eq(schema.teamResource.id, link.id));
    expect(left).toHaveLength(0);
  });
});
