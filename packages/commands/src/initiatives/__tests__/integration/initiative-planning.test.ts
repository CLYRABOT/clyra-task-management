import { createDb, runMigrations, schema } from "@clyra/db";
import { type CreateInitiativeInput, newId } from "@clyra/domain";
import { yStateToMarkdown } from "@clyra/richtext";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  addInitiativeParent,
  addInitiativeProject,
  createInitiative,
  createProject,
  createProjectLabel,
  createWorkspace,
  deleteInitiative,
  deleteProject,
  loadActor,
  removeInitiativeParent,
  richDocAccess,
  syncGroupsFor,
  updateInitiative,
} from "../../../index.ts";
import { aWorld, outcome, type Person, type World } from "../../../testing/index.ts";

const url = process.env.DATABASE_URL ?? "";

describe.skipIf(!url)("Initiatives: planning goals across projects", () => {
  const { db, pool } = createDb(url || "postgres://unused");
  let world: World;
  let ws = "";
  let owner: Person;
  let member: Person;
  let guest: Person;
  let engId = "";
  let privateTeamId = "";

  let n = 0;
  /** An initiative with a unique name, made by the owner unless given. */
  const anInitiative = (over: Partial<CreateInitiativeInput> = {}, by: Person = owner) =>
    createInitiative(by.as, ws, { id: newId(), name: `Goal ${world.tag} ${n++}`, ...over });
  const nest = (initiativeId: string, parentId: string) =>
    addInitiativeParent(owner.as, ws, { id: newId(), initiativeId, parentId });
  const aProjectIn = (teamId: string) =>
    createProject(owner.as, ws, {
      id: newId(),
      name: `Project ${newId().slice(-8)}`,
      teamIds: [teamId],
    });
  /**
   * Sync actions after `head` as `model:action:groups`, leaving out auto-subscriptions and the
   * notifications a running worker (`pnpm dev`) may write from the outbox at any moment.
   */
  const syncedSince = async (head: number) =>
    (await world.syncedSince(head))
      .filter((a) => a.model !== "subscription" && a.model !== "notification")
      .map((a) => `${a.model}:${a.action}:${[...a.syncGroups].join(",")}`);
  const initiativeChange = async (head: number) =>
    (await world.syncedSince(head)).find((a) => a.model === "initiative");

  beforeAll(async () => {
    await runMigrations(url);
    world = await aWorld(db, "Goals");
    ws = world.workspaceId;
    owner = world.owner;
    member = await world.aPerson("Member");
    guest = await world.aPerson("Guest", "guest");
    engId = (await world.aTeam("Engineering", "ENG")).id;
    // A private team only the owner belongs to
    privateTeamId = (await world.aTeam("Secret", "SEC")).id;
    await db.update(schema.team).set({ private: true }).where(eq(schema.team.id, privateTeamId));
  });
  afterAll(() => pool.end());

  describe("creating an initiative", () => {
    it("numbers initiatives in order across the workspace", async () => {
      const first = await anInitiative();
      const second = await anInitiative({}, member);
      expect(second.number).toBe(first.number + 1);
    });

    it("saves the owner, status and a quarter target date as the quarter's first day", async () => {
      const goal = await anInitiative({
        ownerId: member.id,
        status: "active",
        targetDate: { date: "2027-05-20", resolution: "quarter" },
      });
      expect(goal).toMatchObject({
        ownerId: member.id,
        status: "active",
        targetDate: "2027-04-01",
        targetDateResolution: "quarter",
        creatorId: owner.id,
      });
    });

    it("stamps the start time of an initiative created as active", async () => {
      const goal = await anInitiative({ status: "active" });
      expect(goal.startedAt).not.toBeNull();
    });

    it("seeds the shared description document from the initial description", async () => {
      const goal = await anInitiative({
        description: {
          type: "doc",
          content: [{ type: "paragraph", content: [{ type: "text", text: "Grow revenue" }] }],
        },
      });
      expect(goal.description).toBe("Grow revenue");
      const [doc] = await db
        .select()
        .from(schema.richDoc)
        .where(eq(schema.richDoc.name, `initiative:${goal.id}:description`));
      expect(doc && yStateToMarkdown(doc.state)).toBe("Grow revenue");
    });

    it("syncs new initiatives to the workspace's full members", async () => {
      const head = await world.syncHead();
      await anInitiative();
      await anInitiative({}, member);
      expect(await syncedSince(head)).toEqual([`initiative:I:wsm:${ws}`, `initiative:I:wsm:${ws}`]);
    });

    it("refuses a name already used, whatever its case", async () => {
      const goal = await anInitiative();
      await expect(anInitiative({ name: goal.name.toUpperCase() })).rejects.toMatchObject({
        code: "conflict",
        field: "name",
      });
    });

    it("refuses a guest as the owner", async () => {
      await expect(anInitiative({ ownerId: guest.id })).rejects.toMatchObject({ field: "ownerId" });
    });
  });

  describe("guests", () => {
    it("don't receive initiatives, while members do", async () => {
      expect(syncGroupsFor(await loadActor(db, ws, guest.id))).not.toContain(`wsm:${ws}`);
      expect(syncGroupsFor(await loadActor(db, ws, member.id))).toContain(`wsm:${ws}`);
    });

    it("can't create initiatives", async () => {
      expect(await outcome(anInitiative({}, guest))).toBe("forbidden");
    });

    it("can't open an initiative's description, while members can edit it", async () => {
      const goal = await anInitiative();
      const ref = { kind: "initiative" as const, id: goal.id };
      expect(await richDocAccess(db, guest.id, ref)).toBeNull();
      expect(await richDocAccess(db, member.id, ref)).toMatchObject({ canWrite: true });
    });

    it("can't relabel an initiative", async () => {
      const goal = await anInitiative();
      expect(await outcome(updateInitiative(guest.as, ws, goal.id, { labelIds: [] }))).toBe(
        "forbidden",
      );
    });
  });

  describe("nesting initiatives", () => {
    it("lets an initiative sit under several parents", async () => {
      const a = await anInitiative();
      const b = await anInitiative({ parentIds: [a.id] });
      const d = await anInitiative();
      expect(await outcome(nest(d.id, a.id))).toBe("ok");
      expect(await outcome(nest(d.id, b.id))).toBe("ok");
    });

    it("refuses a parent that would make a loop", async () => {
      // Given a → b → c, and d under a
      const a = await anInitiative();
      const b = await anInitiative({ parentIds: [a.id] });
      const c = await anInitiative({ parentIds: [b.id] });
      const d = await anInitiative();
      await nest(d.id, a.id);
      // Then a can't go under any of its descendants
      expect(await outcome(nest(a.id, c.id))).toBe("validation");
      expect(await outcome(nest(a.id, d.id))).toBe("validation");
      expect(await outcome(nest(b.id, a.id))).toBe("validation");
    });

    it("allows five levels and refuses a sixth", async () => {
      const l1 = await anInitiative();
      const l2 = await anInitiative({ parentIds: [l1.id] });
      const l3 = await anInitiative({ parentIds: [l2.id] });
      const l4 = await anInitiative({ parentIds: [l3.id] });
      const l5 = await anInitiative({ parentIds: [l4.id] });
      expect(l5.id).toBeTruthy();
      await expect(anInitiative({ parentIds: [l5.id] })).rejects.toMatchObject({
        field: "parentIds",
      });
    });

    it("lets an initiative be nested elsewhere once its parent link is removed", async () => {
      const a = await anInitiative();
      const c = await anInitiative({ parentIds: [a.id] });
      const e = await anInitiative({ parentIds: [c.id] });
      const [link] = await db
        .select()
        .from(schema.initiativeParent)
        .where(eq(schema.initiativeParent.initiativeId, e.id));
      await removeInitiativeParent(owner.as, ws, link?.id ?? "");
      expect(await outcome(nest(e.id, a.id))).toBe("ok");
    });
  });

  describe("linking projects", () => {
    const link = (initiativeId: string, projectId: string, by: Person = owner) =>
      addInitiativeProject(by.as, ws, { id: newId(), initiativeId, projectId });

    it("links a project once", async () => {
      const goal = await anInitiative();
      const project = await aProjectIn(engId);
      expect(await outcome(link(goal.id, project.id))).toBe("ok");
      expect(await outcome(link(goal.id, project.id))).toBe("conflict");
    });

    it("refuses a project of a private team the member isn't in, but lets its member link it", async () => {
      const goal = await anInitiative();
      const hidden = await aProjectIn(privateTeamId);
      await expect(link(goal.id, hidden.id, member)).rejects.toMatchObject({ field: "projectId" });
      expect(await outcome(link(goal.id, hidden.id, owner))).toBe("ok");
    });

    it("drops a deleted project from its initiatives, and syncs the unlink", async () => {
      // Given an initiative with two projects
      const goal = await anInitiative();
      const gone = await aProjectIn(engId);
      const kept = await aProjectIn(privateTeamId);
      await link(goal.id, gone.id);
      await link(goal.id, kept.id);
      // When one project is deleted
      const head = await world.syncHead();
      await deleteProject(owner.as, ws, gone.id);
      // Then only the other is still linked
      expect(await syncedSince(head)).toContain(`initiative_project:D:wsm:${ws}`);
      const left = await db
        .select()
        .from(schema.initiativeProject)
        .where(eq(schema.initiativeProject.initiativeId, goal.id));
      expect(left.map((l) => l.projectId)).toEqual([kept.id]);
    });
  });

  describe("updating an initiative", () => {
    it("stamps the start and completion times when it is completed", async () => {
      const goal = await anInitiative();
      const done = await updateInitiative(member.as, ws, goal.id, { status: "completed" });
      expect(done.completedAt).not.toBeNull();
      expect(done.startedAt).not.toBeNull();
    });

    it("syncs only the fields that changed", async () => {
      const goal = await anInitiative();
      const head = await world.syncHead();
      await updateInitiative(member.as, ws, goal.id, {
        status: "completed",
        summary: "Done and dusted",
      });
      const change = await initiativeChange(head);
      expect(Object.keys(change?.data ?? {}).sort()).toEqual([
        "completedAt",
        "startedAt",
        "status",
        "summary",
        "updatedAt",
      ]);
    });

    it("syncs nothing when nothing changed", async () => {
      const goal = await anInitiative({ summary: "Done and dusted" });
      const head = await world.syncHead();
      await updateInitiative(member.as, ws, goal.id, { summary: "Done and dusted" });
      expect(await world.syncHead()).toBe(head);
    });
  });

  describe("deleting an initiative", () => {
    it("removes its parent and child links", async () => {
      const parent = await anInitiative();
      const goal = await anInitiative({ parentIds: [parent.id] });
      await anInitiative({ parentIds: [goal.id] });
      await deleteInitiative(member.as, ws, goal.id);
      const links = await db
        .select()
        .from(schema.initiativeParent)
        .where(eq(schema.initiativeParent.workspaceId, ws));
      expect(links.some((l) => l.initiativeId === goal.id || l.parentId === goal.id)).toBe(false);
    });

    it("keeps its sub-initiatives, now at the top", async () => {
      const goal = await anInitiative();
      const child = await anInitiative({ parentIds: [goal.id] });
      await deleteInitiative(member.as, ws, goal.id);
      expect(await outcome(updateInitiative(owner.as, ws, child.id, { priority: 2 }))).toBe("ok");
    });

    it("treats a deleted initiative as missing", async () => {
      const goal = await anInitiative();
      await deleteInitiative(member.as, ws, goal.id);
      expect(await outcome(updateInitiative(owner.as, ws, goal.id, { priority: 2 }))).toBe(
        "not_found",
      );
    });
  });

  describe("labels", () => {
    const aProjectLabel = (workspaceId: string, name: string) =>
      createProjectLabel(owner.as, workspaceId, { id: newId(), name, color: "#22C55E" });

    it("labels initiatives with the workspace's project labels, once each, in id order", async () => {
      const growth = await aProjectLabel(ws, `Growth ${newId().slice(-8)}`);
      const infra = await aProjectLabel(ws, `Infra ${newId().slice(-8)}`);
      const goal = await anInitiative({ labelIds: [infra.id, growth.id, growth.id] }, member);
      expect(goal.labelIds).toEqual([growth.id, infra.id].sort());
    });

    it("refuses another workspace's label", async () => {
      const other = await createWorkspace(owner.as, {
        name: "Other",
        urlKey: `oth-${world.tag}`,
        logoUrl: null,
      });
      const foreign = await aProjectLabel(other?.id ?? "", "Foreign");
      await expect(anInitiative({ labelIds: [foreign.id] })).rejects.toMatchObject({
        code: "validation",
        field: "labelIds",
      });
    });

    it("replaces the labels and syncs the new set to members", async () => {
      // Given an initiative with two labels
      const growth = await aProjectLabel(ws, `Growth ${newId().slice(-8)}`);
      const infra = await aProjectLabel(ws, `Infra ${newId().slice(-8)}`);
      const goal = await anInitiative({ labelIds: [growth.id, infra.id] }, member);
      // When a member keeps only one
      const head = await world.syncHead();
      const changed = await updateInitiative(member.as, ws, goal.id, { labelIds: [infra.id] });
      // Then only that one is linked and synced
      expect(changed.labelIds).toEqual([infra.id]);
      const change = await initiativeChange(head);
      expect(change?.data).toMatchObject({ labelIds: [infra.id] });
      expect(change?.syncGroups).toEqual([`wsm:${ws}`]);
      const links = await db
        .select()
        .from(schema.initiativeLabelLink)
        .where(eq(schema.initiativeLabelLink.initiativeId, goal.id));
      expect(links.map((l) => l.labelId)).toEqual([infra.id]);
    });

    it("syncs nothing when the same labels are set again", async () => {
      const infra = await aProjectLabel(ws, `Infra ${newId().slice(-8)}`);
      const goal = await anInitiative({ labelIds: [infra.id] }, member);
      const head = await world.syncHead();
      await updateInitiative(member.as, ws, goal.id, { labelIds: [infra.id] });
      expect(await world.syncHead()).toBe(head);
    });
  });
});
