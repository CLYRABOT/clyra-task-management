import { createDb, runMigrations, schema } from "@clyra/db";
import { newId } from "@clyra/domain";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  CommandError,
  createComment,
  createIssue,
  createProject,
  createTeam,
  createWorkspace,
  deleteTeam,
  retireTeam,
  unretireTeam,
  updateIssue,
  updateProject,
  updateTeam,
} from "../../../index.ts";

const url = process.env.DATABASE_URL ?? "";

describe.skipIf(!url)("retiring and restoring a team (T11)", () => {
  const { db, pool } = createDb(url || "postgres://unused");
  const tag = `${Date.now()}${Math.floor(Math.random() * 1e4)}`;
  const as = (principalId: string) => ({ db, principalId });
  const err = (p: Promise<unknown>) =>
    p.then(
      () => "ok",
      (e: unknown) => (e instanceof CommandError ? `${e.code}: ${e.message}` : String(e)),
    );
  let owner = "";
  let ws = "";
  let eng = "";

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
  const stateType = async (issueId: string) =>
    (
      await db
        .select({ type: schema.workflowState.type })
        .from(schema.issue)
        .innerJoin(schema.workflowState, eq(schema.workflowState.id, schema.issue.stateId))
        .where(eq(schema.issue.id, issueId))
    )[0]?.type;

  beforeAll(async () => {
    await runMigrations(url);
    owner = newId();
    await db.insert(schema.user).values({
      id: owner,
      name: "Owner",
      username: owner,
      email: `owner.${tag}@example.com`,
      emailVerified: true,
    });
    await db.insert(schema.principal).values({ id: owner, kind: "user" });
    ws =
      (await createWorkspace(as(owner), { name: "Retire", urlKey: `rt-${tag}`, logoUrl: null }))
        ?.id ?? "";
    eng = (await createTeam(as(owner), ws, { name: "Eng", key: "ENG" }))?.id ?? "";
  });

  afterAll(async () => {
    await pool.end();
  });

  it("cancels open issues, then freezes the team, its issues and its only-team projects", async () => {
    const old = (await createTeam(as(owner), ws, { name: "Legacy", key: "LEG" }))?.id ?? "";
    const open = await newIssue(old, "Still open");
    const project = await createProject(as(owner), ws, {
      id: newId(),
      name: "Legacy app",
      teamIds: [old],
    });
    const shared = await createProject(as(owner), ws, {
      id: newId(),
      name: "Shared",
      teamIds: [old, eng],
    });
    const team = await retireTeam(as(owner), ws, old, { openIssues: "cancel" });
    expect(team.retiredAt).not.toBeNull();
    expect(await stateType(open?.id ?? "")).toBe("canceled");

    expect(await err(updateIssue(as(owner), ws, open?.id ?? "", { title: "Nope" }))).toBe(
      "conflict: Team is retired",
    );
    expect(await err(newIssue(old, "Nope"))).toBe("conflict: Team is retired");
    expect(await err(updateTeam(as(owner), ws, old, { name: "Renamed" }))).toBe(
      "conflict: Team is retired",
    );
    expect(
      await err(
        createComment(as(owner), ws, {
          id: newId(),
          issueId: open?.id ?? "",
          parentId: null,
          body: {
            type: "doc",
            content: [{ type: "paragraph", content: [{ type: "text", text: "Hi" }] }],
          } as never,
        }),
      ),
    ).toBe("conflict: Team is retired");
    expect(await err(updateProject(as(owner), ws, project?.id ?? "", { name: "Frozen" }))).toBe(
      "conflict: Team is retired",
    );
    // A project that still has an active team stays editable.
    expect(await err(updateProject(as(owner), ws, shared?.id ?? "", { name: "Still live" }))).toBe(
      "ok",
    );

    await unretireTeam(as(owner), ws, old);
    expect(await err(updateIssue(as(owner), ws, open?.id ?? "", { title: "Back" }))).toBe("ok");
  });

  it("keeps open issues when asked, and a retired team can still be deleted", async () => {
    const old = (await createTeam(as(owner), ws, { name: "Keep", key: "KEP" }))?.id ?? "";
    const open = await newIssue(old, "Kept open");
    await retireTeam(as(owner), ws, old, { openIssues: "keep" });
    expect(await stateType(open?.id ?? "")).not.toBe("canceled");
    expect(await err(retireTeam(as(owner), ws, old, { openIssues: "keep" }))).toBe(
      "conflict: Team is retired",
    );
    expect(await err(deleteTeam(as(owner), ws, old, { confirmKey: "KEP" }))).toBe("ok");
  });
});
