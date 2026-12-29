import { createDb, runMigrations, schema } from "@clyra/db";
import { newId } from "@clyra/domain";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  acceptInvitation,
  CommandError,
  createIssue,
  createLabel,
  createProject,
  createProjectLabel,
  createTeam,
  createWorkspace,
  deleteLabel,
  deleteProjectLabel,
  inviteMembers,
  labelUsage,
  setIssueLabels,
  updateLabel,
  updateProjectLabel,
} from "../../../index.ts";

const url = process.env.DATABASE_URL ?? "";

describe.skipIf(!url)("label groups, project labels and usage", () => {
  const { db, pool } = createDb(url || "postgres://unused");
  const tag = `${Date.now()}${Math.floor(Math.random() * 1e4)}`;
  const as = (principalId: string) => ({ db, principalId });
  let owner = "";
  let member = "";
  let ws = "";
  let eng = "";

  async function makeUser(name: string) {
    const id = newId();
    const email = `${name}.${tag}@example.com`;
    await db.insert(schema.user).values({ id, name, username: id, email, emailVerified: true });
    await db.insert(schema.principal).values({ id, kind: "user" });
    return { id, email };
  }

  const code = (p: Promise<unknown>) =>
    p.then(
      () => "ok",
      (e: unknown) => (e instanceof CommandError ? e.code : String(e)),
    );

  const label = (name: string, extra: Partial<Parameters<typeof createLabel>[2]> = {}) =>
    createLabel(as(owner), ws, { id: newId(), teamId: null, name, color: "#5e6ad2", ...extra });

  async function issue(labelIds: string[] = []) {
    const id = newId();
    await createIssue(as(owner), ws, {
      id,
      teamId: eng,
      title: `Issue ${id.slice(-4)}`,
      description: null,
      stateId: null,
      assigneeId: null,
      priority: 0,
      estimate: null,
      labelIds,
      parentId: null,
      dueDate: null,
    } as Parameters<typeof createIssue>[2]);
    return id;
  }

  beforeAll(async () => {
    await runMigrations(url);
    owner = (await makeUser("owner")).id;
    ws =
      (await createWorkspace(as(owner), { name: "Labels", urlKey: `lbl-${tag}`, logoUrl: null }))
        ?.id ?? "";
    eng = (await createTeam(as(owner), ws, { name: "Eng", key: "ENG" }))?.id ?? "";
    const u = await makeUser("member");
    member = u.id;
    const res = await inviteMembers(as(owner), ws, {
      invites: [{ email: u.email, role: "member" }],
    });
    await acceptInvitation(as(member), { token: res.tokens[0]?.token ?? "" });
  });

  afterAll(async () => {
    await pool.end();
  });

  it("keeps groups one level deep and in one scope", async () => {
    const group = await label("Type", { isGroup: true });
    const bug = await label("Bug", { parentId: group.id, description: "Something broke" });
    expect(bug).toMatchObject({ parentId: group.id, description: "Something broke" });

    // Not a group, a group inside a group, and a team label in a workspace group are refused.
    expect(await code(label("Nested", { parentId: bug.id }))).toBe("validation");
    expect(await code(label("Inner", { isGroup: true, parentId: group.id }))).toBe("validation");
    expect(await code(label("Team one", { teamId: eng, parentId: group.id }))).toBe("validation");

    const loose = await label("Loose");
    await updateLabel(as(owner), ws, loose.id, { parentId: group.id });
    const [row] = await db.select().from(schema.label).where(eq(schema.label.id, loose.id));
    expect(row?.parentId).toBe(group.id);
  });

  it("applies at most one label per group and never the group itself", async () => {
    const group = await label("Size", { isGroup: true });
    const small = await label("Small", { parentId: group.id });
    const large = await label("Large", { parentId: group.id });
    const other = await label("Docs");
    const id = await issue([small.id, other.id]);
    expect(await code(setIssueLabels(as(owner), ws, id, { labelIds: [small.id, large.id] }))).toBe(
      "validation",
    );
    expect(await code(setIssueLabels(as(owner), ws, id, { labelIds: [group.id] }))).toBe(
      "validation",
    );
    expect(await code(issue([small.id, large.id]))).toBe("validation");
    expect(await code(setIssueLabels(as(owner), ws, id, { labelIds: [large.id] }))).toBe("ok");

    // Deleting the group leaves its labels, ungrouped.
    await deleteLabel(as(owner), ws, group.id);
    const [left] = await db.select().from(schema.label).where(eq(schema.label.id, large.id));
    expect(left?.parentId).toBeNull();
  });

  it("counts usage per label with when it was last applied", async () => {
    const used = await label("Counted");
    await issue([used.id]);
    await issue([used.id]);
    const { issueLabels } = await labelUsage(as(member), ws);
    const row = issueLabels.find((u) => u.labelId === used.id);
    expect(row?.count).toBe(2);
    expect(row?.lastAppliedAt).not.toBeNull();
  });

  it("edits project labels; only admins delete them, and projects drop them", async () => {
    const pl = await createProjectLabel(as(member), ws, {
      id: newId(),
      name: "Q1",
      color: "#22c55e",
    });
    await updateProjectLabel(as(member), ws, pl.id, { name: "Q1 2027", description: "Goals" });
    const [row] = await db
      .select()
      .from(schema.projectLabel)
      .where(eq(schema.projectLabel.id, pl.id));
    expect(row).toMatchObject({ name: "Q1 2027", description: "Goals" });

    const project = await createProject(as(owner), ws, {
      id: newId(),
      name: `Launch ${tag}`,
      teamIds: [eng],
      labelIds: [pl.id],
    });
    const usage = await labelUsage(as(owner), ws);
    expect(usage.projectLabels.find((u) => u.labelId === pl.id)?.count).toBe(1);

    expect(await code(deleteProjectLabel(as(member), ws, pl.id))).toBe("forbidden");
    await deleteProjectLabel(as(owner), ws, pl.id);
    const links = await db
      .select()
      .from(schema.projectLabelLink)
      .where(eq(schema.projectLabelLink.projectId, project?.id ?? ""));
    expect(links).toHaveLength(0);
  });
});
