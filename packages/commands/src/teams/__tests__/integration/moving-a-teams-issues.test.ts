import { createDb, runMigrations, schema } from "@clyra/db";
import { newId } from "@clyra/domain";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  CommandError,
  createIssue,
  createLabel,
  createTeam,
  createWorkspace,
  findIssueByIdentifier,
  getTeamIssueMove,
  runTeamIssueMove,
  startTeamIssueMove,
} from "../../../index.ts";

const url = process.env.DATABASE_URL ?? "";

describe.skipIf(!url)("moving all of a team's issues to another team (T12)", () => {
  const { db, pool } = createDb(url || "postgres://unused");
  const tag = `${Date.now()}${Math.floor(Math.random() * 1e4)}`;
  const as = (principalId: string) => ({ db, principalId });
  const code = (p: Promise<unknown>) =>
    p.then(
      () => "ok",
      (e: unknown) => (e instanceof CommandError ? e.code : String(e)),
    );
  let owner = "";
  let ws = "";
  let from = "";
  let to = "";

  const newIssue = (teamId: string, title: string, labelIds: string[] = []) =>
    createIssue(as(owner), ws, {
      id: newId(),
      teamId,
      title,
      description: null,
      stateId: null,
      assigneeId: null,
      priority: 0,
      estimate: null,
      labelIds,
      parentId: null,
      dueDate: null,
    });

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
      (await createWorkspace(as(owner), { name: "Move", urlKey: `mv-${tag}`, logoUrl: null }))
        ?.id ?? "";
    from = (await createTeam(as(owner), ws, { name: "Old", key: "OLD" }))?.id ?? "";
    to = (await createTeam(as(owner), ws, { name: "New", key: "NEW" }))?.id ?? "";
  });

  afterAll(async () => {
    await pool.end();
  });

  it("refuses the same team and an empty team", async () => {
    expect(await code(startTeamIssueMove(as(owner), ws, from, { toTeamId: from }))).toBe(
      "validation",
    );
    expect(await code(startTeamIssueMove(as(owner), ws, from, { toTeamId: to }))).toBe(
      "validation",
    );
  });

  it("moves every issue with a new identifier, an alias, and labels matched by name", async () => {
    const bug = await createLabel(as(owner), ws, {
      id: newId(),
      teamId: from,
      name: "Bug",
      color: "#e5484d",
    });
    const theirs = await createLabel(as(owner), ws, {
      id: newId(),
      teamId: to,
      name: "bug",
      color: "#e5484d",
    });
    const lonely = await createLabel(as(owner), ws, {
      id: newId(),
      teamId: from,
      name: "Only here",
      color: "#5e6ad2",
    });
    const a = await newIssue(from, "First", [bug?.id ?? "", lonely?.id ?? ""]);
    await newIssue(from, "Second");
    const run = await startTeamIssueMove(as(owner), ws, from, { toTeamId: to });
    expect(run).toMatchObject({ status: "running", total: 2, moved: 0 });
    expect(await code(startTeamIssueMove(as(owner), ws, from, { toTeamId: to }))).toBe("conflict");

    await runTeamIssueMove(db, run.id);
    expect(await getTeamIssueMove(as(owner), ws, run.id)).toMatchObject({
      status: "done",
      moved: 2,
      failed: 0,
    });
    const left = await db.select().from(schema.issue).where(eq(schema.issue.teamId, from));
    expect(left).toHaveLength(0);
    // The old identifier still opens the issue.
    const found = await findIssueByIdentifier(as(owner), ws, "OLD-1");
    expect(found?.id).toBe(a?.id);
    const labels = await db
      .select({ labelId: schema.issueLabel.labelId })
      .from(schema.issueLabel)
      .where(eq(schema.issueLabel.issueId, a?.id ?? ""));
    expect(labels.map((l) => l.labelId)).toEqual([theirs?.id]);
    // A rerun (a job retry) finds nothing left and changes nothing.
    await runTeamIssueMove(db, run.id);
    expect((await getTeamIssueMove(as(owner), ws, run.id)).moved).toBe(2);
  });
});
