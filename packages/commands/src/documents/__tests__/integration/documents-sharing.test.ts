import { createDb, runMigrations, schema } from "@clyra/db";
import { newId } from "@clyra/domain";
import { and, asc, eq, gt } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createDocument,
  createWorkspace,
  loadActor,
  recordDocumentView,
  requireDocument,
  setDocumentLinkAccess,
  shareDocument,
  visibleDocumentRootIds,
} from "../../../index.ts";

const url = process.env.DATABASE_URL ?? "";

describe.skipIf(!url)("document sharing", () => {
  const { db, pool } = createDb(url || "postgres://unused");
  const tag = `${Date.now()}${Math.floor(Math.random() * 1e4)}`;
  let owner = "";
  let member = "";
  let other = "";
  let guest = "";
  let outsider = "";
  let ws = "";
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
  const head = async () =>
    (await db.select().from(schema.workspace).where(eq(schema.workspace.id, ws)))[0]?.lastSyncId ??
    0;
  const actionsSince = async (since: number) =>
    (
      await db
        .select()
        .from(schema.syncAction)
        .where(and(eq(schema.syncAction.workspaceId, ws), gt(schema.syncAction.syncId, since)))
        .orderBy(asc(schema.syncAction.syncId))
    ).map((a) => `${a.model}:${a.action}:${[...a.syncGroups].join(",")}`);
  const access = async (who: string, id: string) => {
    const actor = await loadActor(db, ws, who);
    return (await requireDocument(db, actor, id, "view").catch(() => ({ access: "none" }))).access;
  };

  beforeAll(async () => {
    await runMigrations(url);
    owner = await makeUser("owner");
    member = await makeUser("member");
    other = await makeUser("other");
    guest = await makeUser("guest");
    outsider = await makeUser("outsider");
    ws =
      (await createWorkspace(as(owner), { name: "Share", urlKey: `shr-${tag}`, logoUrl: null }))
        ?.id ?? "";
    await addMember(member, "member");
    await addMember(other, "member");
    await addMember(guest, "guest");
  });
  afterAll(async () => {
    await pool.end();
  });

  it("adds people, sends them the tree, changes roles and removes them", async () => {
    const d = await createDocument(as(owner), ws, { id: newId(), title: "Plan" });
    const page = await createDocument(as(owner), ws, { id: newId(), title: "P", parentId: d.id });
    const since = await head();
    await shareDocument(as(owner), ws, d.id, { principalId: member, role: "viewer" });
    const acts = await actionsSince(since);
    expect(acts[0]).toBe(`document_member:I:user:${owner},user:${member}`);
    // The whole tree goes to them, root first.
    expect(acts.slice(1, 3)).toEqual([`document:I:user:${member}`, `document:I:user:${member}`]);
    expect(await access(member, page.id)).toBe("view");
    expect((await visibleDocumentRootIds(db, await loadActor(db, ws, member))).has(d.id)).toBe(
      true,
    );

    await shareDocument(as(owner), ws, d.id, { principalId: member, role: "editor" });
    expect(await access(member, d.id)).toBe("edit");
    // An editor may share on with others.
    await shareDocument(as(member), ws, d.id, { principalId: other, role: "viewer" });
    expect(await access(other, d.id)).toBe("view");

    const before = await head();
    await shareDocument(as(owner), ws, d.id, { principalId: member, role: null });
    expect(await access(member, d.id)).toBe("none");
    expect(await actionsSince(before)).toContain(`document:D:user:${member}`);
  });

  it("refuses the owner, outsiders, viewers and guests who don't own the tree", async () => {
    const d = await createDocument(as(owner), ws, { id: newId(), title: "Locked" });
    await expect(
      shareDocument(as(owner), ws, d.id, { principalId: owner, role: "editor" }),
    ).rejects.toMatchObject({ code: "validation" });
    await expect(
      shareDocument(as(owner), ws, d.id, { principalId: outsider, role: "editor" }),
    ).rejects.toMatchObject({ code: "not_found" });
    await shareDocument(as(owner), ws, d.id, { principalId: member, role: "viewer" });
    await expect(
      shareDocument(as(member), ws, d.id, { principalId: other, role: "viewer" }),
    ).rejects.toMatchObject({ code: "forbidden" });
    await shareDocument(as(owner), ws, d.id, { principalId: guest, role: "editor" });
    await expect(
      shareDocument(as(guest), ws, d.id, { principalId: other, role: "viewer" }),
    ).rejects.toMatchObject({ code: "forbidden" });
    // A guest may share their own documents.
    const mine = await createDocument(as(guest), ws, { id: newId(), title: "Guest notes" });
    await shareDocument(as(guest), ws, mine.id, { principalId: member, role: "viewer" });
  });

  it("link access reaches link openers, and turning it off takes it back", async () => {
    const d = await createDocument(as(owner), ws, { id: newId(), title: "Linked" });
    await setDocumentLinkAccess(as(owner), ws, d.id, { linkAccess: "edit" });
    await recordDocumentView(as(other), ws, d.id, { viaLink: true });
    expect(await access(other, d.id)).toBe("edit");

    const since = await head();
    await setDocumentLinkAccess(as(owner), ws, d.id, { linkAccess: "none" });
    expect(await access(other, d.id)).toBe("none");
    expect(await actionsSince(since)).toContain(`document:D:user:${other}`);

    // Back on: the earlier opener gets the tree again without opening the link anew.
    const again = await head();
    await setDocumentLinkAccess(as(owner), ws, d.id, { linkAccess: "view" });
    expect(await access(other, d.id)).toBe("view");
    expect(await actionsSince(again)).toContain(`document:I:user:${other}`);
  });
});
