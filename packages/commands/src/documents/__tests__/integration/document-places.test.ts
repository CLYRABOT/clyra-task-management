import { createDb, runMigrations, schema } from "@clyra/db";
import { newId } from "@clyra/domain";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { documentGroups, loadDocument } from "../../../document-access/index.ts";
import {
  createDocument,
  createInitiative,
  loadActor,
  updateDocument,
  visibleDocumentRootIds,
} from "../../../index.ts";
import { aWorld, outcome, type Person, type World } from "../../../testing/index.ts";

const url = process.env.DATABASE_URL ?? "";

describe.skipIf(!url)("Documents: where a document lives decides who sees it", () => {
  const { db, pool } = createDb(url || "postgres://unused");
  let world: World;
  let member: Person;
  let guest: Person;
  let privateTeamId = "";

  const aDocument = (by: Person, input: Omit<Parameters<typeof createDocument>[2], "id">) =>
    createDocument(by.as, world.workspaceId, { id: newId(), ...input });
  const sees = async (who: Person, documentId: string) =>
    (await visibleDocumentRootIds(db, await loadActor(db, world.workspaceId, who.id))).has(
      documentId,
    );
  const syncedSince = async (head: number) =>
    (await world.syncedSince(head)).map(
      (a) => `${a.model}:${a.action}:${[...a.syncGroups].join(",")}`,
    );

  beforeAll(async () => {
    await runMigrations(url);
    world = await aWorld(db, "Docs");
    member = await world.aPerson("Member", "member");
    guest = await world.aPerson("Guest", "guest");
    // A private team only the owner is in
    privateTeamId = (await world.aTeam("Secret", "SEC")).id;
    await db.update(schema.team).set({ private: true }).where(eq(schema.team.id, privateTeamId));
  });
  afterAll(() => pool.end());

  describe("My documents", () => {
    it("starts a personal document as its own one-page tree, owned by its creator", async () => {
      const notes = await aDocument(member, { title: "Notes" });
      expect(notes).toMatchObject({
        container: "personal",
        ownerId: member.id,
        depth: 1,
        rootId: notes.id,
      });
    });

    it("syncs a personal document, and the creator following it, to the creator only", async () => {
      const head = await world.syncHead();
      await aDocument(member, { title: "Diary" });
      expect(await syncedSince(head)).toEqual([
        `document:I:user:${member.id}`,
        `subscription:I:user:${member.id}`,
      ]);
    });

    it("shows a personal document to its owner and not even to an admin", async () => {
      const notes = await aDocument(member, { title: "Private notes" });
      expect(await sees(member, notes.id)).toBe(true);
      expect(await sees(world.owner, notes.id)).toBe(false);
    });

    it("treats someone else's personal document as missing when an admin edits it", async () => {
      const notes = await aDocument(member, { title: "Mine" });
      expect(
        await outcome(updateDocument(world.owner.as, world.workspaceId, notes.id, { title: "x" })),
      ).toBe("not_found");
    });
  });

  describe("the workspace", () => {
    it("shows a workspace document to every member but not to guests", async () => {
      const handbook = await aDocument(member, {
        title: "Handbook",
        place: { container: "workspace" },
      });
      expect(await sees(world.owner, handbook.id)).toBe(true);
      expect(await sees(guest, handbook.id)).toBe(false);
    });

    it("lets every member edit a workspace document", async () => {
      const handbook = await aDocument(member, {
        title: "Wiki",
        place: { container: "workspace" },
      });
      expect(
        await outcome(
          updateDocument(world.owner.as, world.workspaceId, handbook.id, {
            title: "Team handbook",
          }),
        ),
      ).toBe("ok");
    });

    it("refuses a guest creating a workspace document", async () => {
      expect(
        await outcome(aDocument(guest, { title: "x", place: { container: "workspace" } })),
      ).toBe("forbidden");
    });
  });

  describe("a private team", () => {
    it("syncs a team document to the team and its owner", async () => {
      const plan = await aDocument(world.owner, {
        title: "Secret plan",
        place: { container: "team", teamId: privateTeamId },
      });
      const found = await loadDocument(db, world.workspaceId, plan.id);
      expect(await documentGroups(db, found?.root ?? ({} as never))).toEqual([
        `team:${privateTeamId}`,
        `user:${world.owner.id}`,
      ]);
    });

    it("hides a team document from members outside the team", async () => {
      const plan = await aDocument(world.owner, {
        title: "Hidden plan",
        place: { container: "team", teamId: privateTeamId },
      });
      expect(await sees(member, plan.id)).toBe(false);
    });

    it("treats the team as missing when an outsider creates a document in it", async () => {
      expect(
        await outcome(
          aDocument(member, { title: "x", place: { container: "team", teamId: privateTeamId } }),
        ),
      ).toBe("not_found");
    });
  });

  describe("an issue", () => {
    it("attaches the document to the issue and syncs it to the issue's team", async () => {
      // Given an issue in the private team
      const issue = await world.anIssue(privateTeamId, { title: "Hidden work" });
      const head = await world.syncHead();
      // When the owner writes a spec for it
      const spec = await aDocument(world.owner, {
        title: "Spec",
        place: { container: "issue", issueId: issue.id },
      });
      // Then it belongs to the issue and the team gets it
      expect(spec).toMatchObject({ container: "issue", issueId: issue.id });
      expect((await syncedSince(head)).find((a) => a.startsWith("document:I:"))).toContain(
        `team:${privateTeamId}`,
      );
    });

    it("shows an issue's document to those who see the issue only", async () => {
      const issue = await world.anIssue(privateTeamId, { title: "Secret work" });
      const spec = await aDocument(world.owner, {
        title: "Spec",
        place: { container: "issue", issueId: issue.id },
      });
      expect(await sees(world.owner, spec.id)).toBe(true);
      expect(await sees(member, spec.id)).toBe(false);
    });
  });

  describe("an initiative", () => {
    const anInitiative = () =>
      createInitiative(world.owner.as, world.workspaceId, {
        id: newId(),
        name: `Goal ${newId()}`,
      });

    it("shows an initiative's document to workspace members but not guests", async () => {
      const goal = await anInitiative();
      const brief = await aDocument(member, {
        title: "Brief",
        place: { container: "initiative", initiativeId: goal.id },
      });
      expect(await sees(world.owner, brief.id)).toBe(true);
      expect(await sees(guest, brief.id)).toBe(false);
    });

    it("refuses a guest writing a document for an initiative", async () => {
      const goal = await anInitiative();
      expect(
        await outcome(
          aDocument(guest, {
            title: "x",
            place: { container: "initiative", initiativeId: goal.id },
          }),
        ),
      ).toMatch(/forbidden|not_found/);
    });
  });
});
