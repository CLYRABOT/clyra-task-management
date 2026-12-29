import { createDb, runMigrations } from "@clyra/db";
import { newId } from "@clyra/domain";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createDocument,
  loadActor,
  requireDocument,
  shareDocument,
  visibleDocumentRootIds,
} from "../../../index.ts";
import { aWorld, outcome, type Person, type World } from "../../../testing/index.ts";

const url = process.env.DATABASE_URL ?? "";

describe.skipIf(!url)("Documents: sharing with people", () => {
  const { db, pool } = createDb(url || "postgres://unused");
  let world: World;
  let member: Person;
  let other: Person;
  let guest: Person;
  let outsider: Person;

  const aDocument = async (by: Person, title = "Plan", parentId?: string) =>
    (await createDocument(by.as, world.workspaceId, { id: newId(), title, parentId })).id;
  const share = (by: Person, documentId: string, with_: Person, role: "viewer" | "editor" | null) =>
    shareDocument(by.as, world.workspaceId, documentId, { principalId: with_.id, role });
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
    world = await aWorld(db, "Share");
    member = await world.aPerson("Member", "member");
    other = await world.aPerson("Other", "member");
    guest = await world.aPerson("Guest", "guest");
    outsider = await world.anOutsider();
  });
  afterAll(() => pool.end());

  describe("adding someone", () => {
    // Given the owner's page with a subpage, shared with a member as viewer
    let top = "";
    let page = "";
    let synced: string[] = [];

    beforeAll(async () => {
      top = await aDocument(world.owner);
      page = await aDocument(world.owner, "P", top);
      const head = await world.syncHead();
      await share(world.owner, top, member, "viewer");
      synced = await syncedSince(head);
    });

    it("syncs the new share to the owner and the person added", () => {
      expect(synced[0]).toBe(`document_member:I:user:${world.owner.id},user:${member.id}`);
    });

    it("sends the person the whole tree, top page first", () => {
      expect(synced.slice(1, 3)).toEqual([
        `document:I:user:${member.id}`,
        `document:I:user:${member.id}`,
      ]);
    });

    it("lets them view the subpages too", async () => {
      expect(await accessOf(member, page)).toBe("view");
    });

    it("lists the tree among their documents", async () => {
      const visible = await visibleDocumentRootIds(
        db,
        await loadActor(db, world.workspaceId, member.id),
      );
      expect(visible.has(top)).toBe(true);
    });
  });

  it("raises a viewer to editor when shared again as editor", async () => {
    const d = await aDocument(world.owner);
    await share(world.owner, d, member, "viewer");
    await share(world.owner, d, member, "editor");
    expect(await accessOf(member, d)).toBe("edit");
  });

  it("lets an editor share the document on", async () => {
    const d = await aDocument(world.owner);
    await share(world.owner, d, member, "editor");
    await share(member, d, other, "viewer");
    expect(await accessOf(other, d)).toBe("view");
  });

  it("takes the document away from someone removed from it", async () => {
    const d = await aDocument(world.owner);
    await share(world.owner, d, member, "editor");
    const head = await world.syncHead();
    await share(world.owner, d, member, null);
    expect(await accessOf(member, d)).toBe("none");
    expect(await syncedSince(head)).toContain(`document:D:user:${member.id}`);
  });

  describe("who can't be added, and who can't share", () => {
    it("refuses sharing with the document's owner", async () => {
      const d = await aDocument(world.owner, "Locked");
      expect(await outcome(share(world.owner, d, world.owner, "editor"))).toBe("validation");
    });

    it("treats someone outside the workspace as missing", async () => {
      const d = await aDocument(world.owner, "Locked");
      expect(await outcome(share(world.owner, d, outsider, "editor"))).toBe("not_found");
    });

    it("refuses a viewer sharing on", async () => {
      const d = await aDocument(world.owner, "Locked");
      await share(world.owner, d, member, "viewer");
      expect(await outcome(share(member, d, other, "viewer"))).toBe("forbidden");
    });

    it("refuses a guest sharing someone else's document, even as editor", async () => {
      const d = await aDocument(world.owner, "Locked");
      await share(world.owner, d, guest, "editor");
      expect(await outcome(share(guest, d, other, "viewer"))).toBe("forbidden");
    });

    it("lets a guest share their own documents", async () => {
      const mine = await aDocument(guest, "Guest notes");
      expect(await outcome(share(guest, mine, member, "viewer"))).toBe("ok");
    });
  });
});
