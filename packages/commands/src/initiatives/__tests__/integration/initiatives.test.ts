import { createDb, runMigrations, schema } from "@clyra/db";
import { type CreateInitiativeInput, newId } from "@clyra/domain";
import { yStateToMarkdown } from "@clyra/richtext";
import { and, asc, eq, gt } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  addInitiativeParent,
  addInitiativeProject,
  createInitiative,
  createInitiativeUpdate,
  createInitiativeUpdateReaction,
  createProject,
  createProjectLabel,
  createTeam,
  createWorkspace,
  deleteInitiative,
  deleteInitiativeUpdate,
  deleteInitiativeUpdateReaction,
  deleteProject,
  loadActor,
  removeInitiativeParent,
  richDocAccess,
  syncGroupsFor,
  updateInitiative,
  updateInitiativeUpdate,
} from "../../../index.ts";

const url = process.env.DATABASE_URL ?? "";

describe.skipIf(!url)("initiatives", () => {
  const { db, pool } = createDb(url || "postgres://unused");
  const tag = `${Date.now()}${Math.floor(Math.random() * 1e4)}`;
  let owner = "";
  let member = "";
  let guest = "";
  let ws = "";
  let eng = "";
  let secret = "";
  const as = (principalId: string) => ({ db, principalId });

  async function makeUser(name: string) {
    const id = newId();
    await db
      .insert(schema.user)
      .values({ id, name, username: id, email: `${name}.${tag}@example.com` });
    await db.insert(schema.principal).values({ id, kind: "user" });
    return id;
  }
  async function addMember(principalId: string, role: "member" | "guest") {
    await db.insert(schema.member).values({ id: newId(), workspaceId: ws, principalId, role });
  }
  let n = 0;
  const initiative = (over: Partial<CreateInitiativeInput> = {}, by = owner) =>
    createInitiative(as(by), ws, { id: newId(), name: `Goal ${tag} ${n++}`, ...over });
  const nest = (initiativeId: string, parentId: string) =>
    addInitiativeParent(as(owner), ws, { id: newId(), initiativeId, parentId });
  const head = async () =>
    (await db.select().from(schema.workspace).where(eq(schema.workspace.id, ws)))[0]?.lastSyncId ??
    0;
  const summary = async (since: number) =>
    (
      await db
        .select()
        .from(schema.syncAction)
        .where(and(eq(schema.syncAction.workspaceId, ws), gt(schema.syncAction.syncId, since)))
        .orderBy(asc(schema.syncAction.syncId))
    ).map((a) => `${a.model}:${a.action}:${[...a.syncGroups].join(",")}`);

  beforeAll(async () => {
    await runMigrations(url);
    owner = await makeUser("owner");
    member = await makeUser("member");
    guest = await makeUser("guest");
    ws =
      (await createWorkspace(as(owner), { name: "Goals", urlKey: `gls-${tag}`, logoUrl: null }))
        ?.id ?? "";
    eng = (await createTeam(as(owner), ws, { name: "Engineering", key: "ENG" })).id;
    secret = (await createTeam(as(owner), ws, { name: "Secret", key: "SEC" })).id;
    await db.update(schema.team).set({ private: true }).where(eq(schema.team.id, secret));
    await addMember(member, "member");
    await addMember(guest, "guest");
  });
  afterAll(() => pool.end());

  it("creates numbered initiatives for members only, with a seeded description", async () => {
    const before = await head();
    const first = await initiative({
      ownerId: member,
      status: "active",
      targetDate: { date: "2027-05-20", resolution: "quarter" },
      description: {
        type: "doc",
        content: [{ type: "paragraph", content: [{ type: "text", text: "Grow revenue" }] }],
      },
    });
    const second = await initiative({}, member);
    expect(second.number).toBe(first.number + 1);
    expect(first).toMatchObject({
      ownerId: member,
      status: "active",
      targetDate: "2027-04-01",
      targetDateResolution: "quarter",
      description: "Grow revenue",
      creatorId: owner,
    });
    expect(first.startedAt).not.toBeNull();
    // The creator and owner are subscribed too (subscriptions.test.ts); this is about the rows.
    const initiativeActs = (await summary(before)).filter((a) => !a.startsWith("subscription:"));
    expect(initiativeActs).toEqual([`initiative:I:wsm:${ws}`, `initiative:I:wsm:${ws}`]);
    const [doc] = await db
      .select()
      .from(schema.richDoc)
      .where(eq(schema.richDoc.name, `initiative:${first.id}:description`));
    expect(doc && yStateToMarkdown(doc.state)).toBe("Grow revenue");

    // Guests neither see nor make initiatives, nor open their documents.
    const g = await loadActor(db, ws, guest);
    expect(syncGroupsFor(g)).not.toContain(`wsm:${ws}`);
    expect(syncGroupsFor(await loadActor(db, ws, member))).toContain(`wsm:${ws}`);
    await expect(initiative({}, guest)).rejects.toMatchObject({ code: "forbidden" });
    const ref = { kind: "initiative" as const, id: first.id };
    expect(await richDocAccess(db, guest, ref)).toBeNull();
    expect(await richDocAccess(db, member, ref)).toMatchObject({ canWrite: true });

    await expect(initiative({ name: first.name.toUpperCase() })).rejects.toMatchObject({
      code: "conflict",
      field: "name",
    });
    await expect(initiative({ ownerId: guest })).rejects.toMatchObject({ field: "ownerId" });
  });

  it("nests under several parents, refusing loops, duplicates and chains past five levels", async () => {
    const a = await initiative();
    const b = await initiative({ parentIds: [a.id] });
    const c = await initiative({ parentIds: [b.id] });
    const d = await initiative();
    await nest(d.id, a.id);
    await nest(d.id, b.id); // a second parent
    await expect(nest(a.id, c.id)).rejects.toMatchObject({ code: "validation" });
    await expect(nest(a.id, d.id)).rejects.toMatchObject({ code: "validation" });
    await expect(nest(b.id, a.id)).rejects.toMatchObject({ code: "validation" });

    // a → b → c is three levels; two more fit, a sixth doesn't.
    const e = await initiative({ parentIds: [c.id] });
    const f = await initiative({ parentIds: [e.id] });
    await expect(initiative({ parentIds: [f.id] })).rejects.toMatchObject({ field: "parentIds" });
    expect(f).toBeTruthy();

    // Removing a link frees the nesting again.
    const [link] = await db
      .select()
      .from(schema.initiativeParent)
      .where(eq(schema.initiativeParent.initiativeId, e.id));
    await removeInitiativeParent(as(owner), ws, link?.id ?? "");
    await nest(e.id, a.id);
  });

  it("links projects the actor can see; a deleted project drops out", async () => {
    const goal = await initiative();
    const p = await createProject(as(owner), ws, {
      id: newId(),
      name: `Project ${tag} A`,
      teamIds: [eng],
    });
    const hidden = await createProject(as(owner), ws, {
      id: newId(),
      name: `Project ${tag} B`,
      teamIds: [secret],
    });
    const link = (projectId: string, by = owner) =>
      addInitiativeProject(as(by), ws, { id: newId(), initiativeId: goal.id, projectId });
    await link(p.id);
    await expect(link(p.id)).rejects.toMatchObject({ code: "conflict" });
    // The private team's project is invisible to a member outside it.
    await expect(link(hidden.id, member)).rejects.toMatchObject({ field: "projectId" });
    await link(hidden.id);

    const before = await head();
    await deleteProject(as(owner), ws, p.id);
    expect(await summary(before)).toContain(`initiative_project:D:wsm:${ws}`);
    const left = await db
      .select()
      .from(schema.initiativeProject)
      .where(eq(schema.initiativeProject.initiativeId, goal.id));
    expect(left.map((l) => l.projectId)).toEqual([hidden.id]);
  });

  it("updates only what changed and stamps status times; delete drops its links", async () => {
    const parent = await initiative();
    const goal = await initiative({ parentIds: [parent.id] });
    const child = await initiative({ parentIds: [goal.id] });
    const before = await head();
    const done = await updateInitiative(as(member), ws, goal.id, {
      status: "completed",
      summary: "Done and dusted",
    });
    expect(done.completedAt).not.toBeNull();
    expect(done.startedAt).not.toBeNull();
    const [u] = await db
      .select()
      .from(schema.syncAction)
      .where(and(eq(schema.syncAction.workspaceId, ws), gt(schema.syncAction.syncId, before)));
    expect(Object.keys(u?.data ?? {}).sort()).toEqual(
      ["canceledAt", "completedAt", "startedAt", "status", "summary", "updatedAt"].filter(
        (k) => k !== "canceledAt",
      ),
    );
    const same = await head();
    await updateInitiative(as(member), ws, goal.id, { summary: "Done and dusted" });
    expect(await head()).toBe(same);

    await deleteInitiative(as(member), ws, goal.id);
    const links = await db
      .select()
      .from(schema.initiativeParent)
      .where(eq(schema.initiativeParent.workspaceId, ws));
    expect(links.some((l) => l.initiativeId === goal.id || l.parentId === goal.id)).toBe(false);
    // The sub-initiative stays, now at the top.
    await expect(updateInitiative(as(owner), ws, child.id, { priority: 2 })).resolves.toBeTruthy();
    await expect(updateInitiative(as(owner), ws, goal.id, { priority: 2 })).rejects.toMatchObject({
      code: "not_found",
    });
  });

  it("labels initiatives with the workspace project labels, refusing other workspaces", async () => {
    const label = (workspaceId: string, name: string) =>
      createProjectLabel(as(owner), workspaceId, { id: newId(), name, color: "#22C55E" });
    const a = await label(ws, `Growth ${tag}`);
    const b = await label(ws, `Infra ${tag}`);
    const other =
      (await createWorkspace(as(owner), { name: "Other", urlKey: `oth-${tag}`, logoUrl: null }))
        ?.id ?? "";
    const foreign = await label(other, `Foreign ${tag}`);

    const goal = await initiative({ labelIds: [b.id, a.id, a.id] }, member);
    expect(goal.labelIds).toEqual([a.id, b.id].sort());
    await expect(initiative({ labelIds: [foreign.id] })).rejects.toMatchObject({
      code: "validation",
      field: "labelIds",
    });

    const before = await head();
    const changed = await updateInitiative(as(member), ws, goal.id, { labelIds: [b.id] });
    expect(changed.labelIds).toEqual([b.id]);
    const [u] = await db
      .select()
      .from(schema.syncAction)
      .where(and(eq(schema.syncAction.workspaceId, ws), gt(schema.syncAction.syncId, before)));
    expect(u?.data).toMatchObject({ labelIds: [b.id] });
    expect(u?.syncGroups).toEqual([`wsm:${ws}`]);
    const links = await db
      .select()
      .from(schema.initiativeLabelLink)
      .where(eq(schema.initiativeLabelLink.initiativeId, goal.id));
    expect(links.map((l) => l.labelId)).toEqual([b.id]);
    // Same labels again: nothing to sync.
    const same = await head();
    await updateInitiative(as(member), ws, goal.id, { labelIds: [b.id] });
    expect(await head()).toBe(same);
    await expect(updateInitiative(as(guest), ws, goal.id, { labelIds: [] })).rejects.toMatchObject({
      code: "forbidden",
    });
  });

  it("posts updates with health for members; reactions; author-only edits; delete clears them", async () => {
    const goal = await initiative();
    const body = {
      type: "doc" as const,
      content: [{ type: "paragraph", content: [{ type: "text", text: "On track so far" }] }],
    };
    const before = await head();
    const update = await createInitiativeUpdate(as(member), ws, {
      id: newId(),
      initiativeId: goal.id,
      health: "at_risk",
      body,
    });
    expect(update.health).toBe("at_risk");
    expect(await summary(before)).toEqual([`initiative_update:I:wsm:${ws}`]);
    await expect(
      createInitiativeUpdate(as(guest), ws, {
        id: newId(),
        initiativeId: goal.id,
        health: "on_track",
        body,
      }),
    ).rejects.toMatchObject({ code: "forbidden" });
    await expect(
      createInitiativeUpdate(as(member), ws, {
        id: newId(),
        initiativeId: goal.id,
        health: "on_track",
        body: { type: "doc", content: [{ type: "paragraph" }] },
      }),
    ).rejects.toMatchObject({ code: "validation", field: "body" });

    await expect(
      updateInitiativeUpdate(as(owner), ws, update.id, { health: "on_track" }),
    ).rejects.toMatchObject({ code: "forbidden" });
    const edited = await updateInitiativeUpdate(as(member), ws, update.id, { health: "off_track" });
    expect(edited.health).toBe("off_track");
    expect(edited.editedAt).not.toBeNull();

    const reaction = await createInitiativeUpdateReaction(as(owner), ws, {
      id: newId(),
      updateId: update.id,
      emoji: "🎉",
    });
    await expect(
      createInitiativeUpdateReaction(as(owner), ws, {
        id: newId(),
        updateId: update.id,
        emoji: "🎉",
      }),
    ).rejects.toMatchObject({ code: "conflict" });
    await expect(deleteInitiativeUpdateReaction(as(member), ws, reaction.id)).rejects.toMatchObject(
      { code: "not_found" },
    );
    await deleteInitiativeUpdateReaction(as(owner), ws, reaction.id);

    // An admin may delete someone else’s update; its reactions go with it.
    await createInitiativeUpdateReaction(as(member), ws, {
      id: newId(),
      updateId: update.id,
      emoji: "👍",
    });
    const beforeDelete = await head();
    await deleteInitiativeUpdate(as(owner), ws, update.id);
    expect(await summary(beforeDelete)).toEqual([
      `initiative_update_reaction:D:wsm:${ws}`,
      `initiative_update:D:wsm:${ws}`,
    ]);

    // Deleting the initiative removes its remaining updates from every replica.
    const kept = await createInitiativeUpdate(as(member), ws, {
      id: newId(),
      initiativeId: goal.id,
      health: "on_track",
      body,
    });
    const beforeGone = await head();
    await deleteInitiative(as(owner), ws, goal.id);
    expect(await summary(beforeGone)).toContain(`initiative_update:D:wsm:${ws}`);
    await expect(
      updateInitiativeUpdate(as(member), ws, kept.id, { health: "at_risk" }),
    ).rejects.toMatchObject({ code: "not_found" });
  });
});
