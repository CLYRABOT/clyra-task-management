import { createDb, runMigrations } from "@clyra/db";
import { newId } from "@clyra/domain";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createDocument,
  loadActor,
  recordDocumentView,
  requireDocument,
  richDocAccess,
  setDocumentLinkAccess,
  visibleDocumentRootIds,
} from "../../../index.ts";
import { aWorld, outcome, type Person, type World } from "../../../testing/index.ts";

const url = process.env.DATABASE_URL ?? "";

describe.skipIf(!url)("Documents: access by link", () => {
  const { db, pool } = createDb(url || "postgres://unused");
  let world: World;
  let member: Person;
  let guest: Person;

  /** A personal document of the owner's, with the given link access. */
  const anOwnersDocument = async (linkAccess?: "view" | "edit") => {
    const d = await createDocument(world.owner.as, world.workspaceId, {
      id: newId(),
      title: "Linked",
    });
    if (linkAccess)
      await setDocumentLinkAccess(world.owner.as, world.workspaceId, d.id, { linkAccess });
    return d.id;
  };
  const openLink = (by: Person, documentId: string) =>
    recordDocumentView(by.as, world.workspaceId, documentId, { viaLink: true });
  const accessOf = async (who: Person, id: string) => {
    const actor = await loadActor(db, world.workspaceId, who.id);
    return (await requireDocument(db, actor, id, "view").catch(() => ({ access: "none" }))).access;
  };
  const syncedSince = async (head: number) =>
    (await world.syncedSince(head)).map(
      (a) => `${a.model}:${a.action}:${[...a.syncGroups].join(",")}`,
    );

  beforeAll(async () => {
    await runMigrations(url);
    world = await aWorld(db, "Links");
    member = await world.aPerson("Member", "member");
    guest = await world.aPerson("Guest", "guest");
  });
  afterAll(() => pool.end());

  it("treats the document as missing when its link isn't shared", async () => {
    const d = await anOwnersDocument();
    expect(await outcome(openLink(member, d))).toBe("not_found");
  });

  it("never lets a guest in by link", async () => {
    const d = await anOwnersDocument("view");
    expect(await outcome(openLink(guest, d))).toBe("not_found");
  });

  it("records the opener's view and syncs the document to them only", async () => {
    const d = await anOwnersDocument("view");
    const head = await world.syncHead();
    await openLink(member, d);
    expect(await syncedSince(head)).toEqual([
      `document_view:I:user:${member.id}`,
      `document:I:user:${member.id}`,
    ]);
  });

  describe("a view link", () => {
    let d = "";
    beforeAll(async () => {
      d = await anOwnersDocument("view");
      await openLink(member, d);
    });

    it("lets the opener view the document but not edit it", async () => {
      const actor = await loadActor(db, world.workspaceId, member.id);
      expect((await requireDocument(db, actor, d, "view")).access).toBe("view");
      expect(await outcome(requireDocument(db, actor, d, "edit"))).toBe("forbidden");
    });

    it("lists the document among the opener's documents", async () => {
      const visible = await visibleDocumentRootIds(
        db,
        await loadActor(db, world.workspaceId, member.id),
      );
      expect(visible.has(d)).toBe(true);
    });

    it("opens the body read-only", async () => {
      expect(await richDocAccess(db, member.id, { kind: "document", id: d })).toMatchObject({
        canWrite: false,
      });
    });
  });

  it("gives edit access to whoever opens an edit link", async () => {
    const d = await anOwnersDocument("edit");
    await openLink(member, d);
    expect(await accessOf(member, d)).toBe("edit");
  });

  describe("turning the link off and on", () => {
    // Given a member who opened an edit link
    let d = "";
    beforeAll(async () => {
      d = await anOwnersDocument("edit");
      await openLink(member, d);
    });

    it("withdraws earlier openers and removes the document from their replica", async () => {
      const head = await world.syncHead();
      await setDocumentLinkAccess(world.owner.as, world.workspaceId, d, { linkAccess: "none" });
      expect(await accessOf(member, d)).toBe("none");
      expect(await syncedSince(head)).toContain(`document:D:user:${member.id}`);
    });

    it("gives earlier openers the document back without opening the link again", async () => {
      const head = await world.syncHead();
      await setDocumentLinkAccess(world.owner.as, world.workspaceId, d, { linkAccess: "view" });
      expect(await accessOf(member, d)).toBe("view");
      expect(await syncedSince(head)).toContain(`document:I:user:${member.id}`);
    });
  });
});
