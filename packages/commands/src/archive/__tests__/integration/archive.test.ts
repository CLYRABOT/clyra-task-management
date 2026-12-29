import { createDb, runMigrations, schema } from "@clyra/db";
import { newId } from "@clyra/domain";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  archiveIssue,
  CommandError,
  createIssue,
  createProject,
  createTeam,
  createWorkspace,
  deleteIssue,
  deleteProject,
  getTeamArchive,
  purgeDeletedItems,
  restoreIssue,
  restoreProject,
  unarchiveIssue,
  updateIssue,
} from "../../../index.ts";

const url = process.env.DATABASE_URL ?? "";

describe.skipIf(!url)("team archive: archive, restore and purge (T16)", () => {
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
  let team = "";

  const newIssue = (title: string) =>
    createIssue(as(owner), ws, {
      id: newId(),
      teamId: team,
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
      (await createWorkspace(as(owner), { name: "Arch", urlKey: `ar-${tag}`, logoUrl: null }))
        ?.id ?? "";
    team = (await createTeam(as(owner), ws, { name: "Eng", key: "ENG" }))?.id ?? "";
  });

  afterAll(async () => {
    await pool.end();
  });

  it("archives an issue read-only, lists it, and unarchives it", async () => {
    const issue = await newIssue("Old news");
    await archiveIssue(as(owner), ws, issue?.id ?? "");
    expect(await err(updateIssue(as(owner), ws, issue?.id ?? "", { title: "No" }))).toBe(
      "conflict: Issue is archived",
    );
    const archive = await getTeamArchive(as(owner), ws, team);
    expect(archive.archivedIssues.map((i) => i.id)).toContain(issue?.id);
    const back = await unarchiveIssue(as(owner), ws, issue?.id ?? "");
    expect(back.id).toBe(issue?.id);
    expect(await err(updateIssue(as(owner), ws, issue?.id ?? "", { title: "Yes" }))).toBe("ok");
  });

  it("restores deleted issues and projects within 30 days", async () => {
    const issue = await newIssue("Oops");
    await deleteIssue(as(owner), ws, issue?.id ?? "");
    const project = await createProject(as(owner), ws, {
      id: newId(),
      name: "Gone",
      teamIds: [team],
    });
    await deleteProject(as(owner), ws, project?.id ?? "");
    const archive = await getTeamArchive(as(owner), ws, team);
    expect(archive.deletedIssues.map((i) => i.id)).toContain(issue?.id);
    expect(archive.deletedProjects.map((p) => p.id)).toContain(project?.id);

    expect((await restoreIssue(as(owner), ws, issue?.id ?? "")).id).toBe(issue?.id);
    const restored = await restoreProject(as(owner), ws, project?.id ?? "");
    expect(restored.teamIds).toEqual([team]);
    const again = await getTeamArchive(as(owner), ws, team);
    expect(again.deletedIssues.map((i) => i.id)).not.toContain(issue?.id);
  });

  it("refuses restores after the window, and the prune purges them", async () => {
    const issue = await newIssue("Ancient");
    await deleteIssue(as(owner), ws, issue?.id ?? "");
    await db
      .update(schema.issue)
      .set({ deletedAt: new Date(Date.now() - 31 * 86_400_000) })
      .where(eq(schema.issue.id, issue?.id ?? ""));
    expect(await err(restoreIssue(as(owner), ws, issue?.id ?? ""))).toMatch(/^conflict/);
    const purged = await purgeDeletedItems(db, { workspaceId: ws });
    expect(purged.issues).toBe(1);
    const left = await db
      .select()
      .from(schema.issue)
      .where(eq(schema.issue.id, issue?.id ?? ""));
    expect(left).toHaveLength(0);
  });
});
