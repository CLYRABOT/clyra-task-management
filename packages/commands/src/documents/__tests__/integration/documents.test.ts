import { createDb, runMigrations, schema } from "@clyra/db";
import { newId } from "@clyra/domain";
import { jsonToYUpdate, yStateToMarkdown } from "@clyra/richtext";
import { and, asc, eq, gt } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { documentGroups, loadDocument } from "../../../document-access/index.ts";
import {
  createDocument,
  createFavorite,
  createInitiative,
  createIssue,
  createTeam,
  createWorkspace,
  deleteDocument,
  duplicateDocument,
  loadActor,
  moveDocument,
  pinDocument,
  purgeDeletedDocuments,
  purgeDocument,
  recordDocumentView,
  requireDocument,
  restoreDocument,
  richDocAccess,
  unpinDocument,
  updateDocument,
  updateDocumentPin,
  visibleDocumentRootIds,
} from "../../../index.ts";

const url = process.env.DATABASE_URL ?? "";

describe.skipIf(!url)("documents", () => {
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
  const visible = async (who: string) => visibleDocumentRootIds(db, await loadActor(db, ws, who));
  const doc = (who: string, input: Parameters<typeof createDocument>[2]) =>
    createDocument(as(who), ws, input);

  beforeAll(async () => {
    await runMigrations(url);
    owner = await makeUser("owner");
    member = await makeUser("member");
    guest = await makeUser("guest");
    ws =
      (await createWorkspace(as(owner), { name: "Docs", urlKey: `doc-${tag}`, logoUrl: null }))
        ?.id ?? "";
    eng = (await createTeam(as(owner), ws, { name: "Engineering", key: "ENG" })).id;
    secret = (await createTeam(as(owner), ws, { name: "Secret", key: "SEC" })).id;
    await db.update(schema.team).set({ private: true }).where(eq(schema.team.id, secret));
    await addMember(member, "member");
    await addMember(guest, "guest");
  });
  afterAll(async () => {
    await pool.end();
  });

  it("creates personal documents that only the owner sees", async () => {
    const since = await head();
    const d = await doc(member, { id: newId(), title: "Notes" });
    expect(d).toMatchObject({ container: "personal", ownerId: member, depth: 1, rootId: d.id });
    // The document, and the creator following it.
    expect(await actionsSince(since)).toEqual([
      `document:I:user:${member}`,
      `subscription:I:user:${member}`,
    ]);
    expect((await visible(member)).has(d.id)).toBe(true);
    expect((await visible(owner)).has(d.id)).toBe(false);
    await expect(updateDocument(as(owner), ws, d.id, { title: "x" })).rejects.toMatchObject({
      code: "not_found",
    });
  });

  it("follows the container: workspace for members, a private team for its members", async () => {
    const wide = await doc(member, {
      id: newId(),
      title: "Handbook",
      place: { container: "workspace" },
    });
    const team = await doc(owner, {
      id: newId(),
      title: "Secret plan",
      place: { container: "team", teamId: secret },
    });
    const root = await loadDocument(db, ws, team.id);
    expect(await documentGroups(db, root?.root ?? ({} as never))).toEqual([
      `team:${secret}`,
      `user:${owner}`,
    ]);
    expect((await visible(owner)).has(wide.id)).toBe(true);
    expect((await visible(guest)).has(wide.id)).toBe(false);
    expect((await visible(member)).has(team.id)).toBe(false);
    await expect(
      doc(guest, { id: newId(), title: "x", place: { container: "workspace" } }),
    ).rejects.toMatchObject({ code: "forbidden" });
    await expect(
      doc(member, { id: newId(), title: "x", place: { container: "team", teamId: secret } }),
    ).rejects.toMatchObject({ code: "not_found" });
    // Workspace documents are editable by every member.
    await updateDocument(as(owner), ws, wide.id, { title: "Team handbook" });
  });

  it("documents of an issue follow its team, of an initiative the workspace members", async () => {
    const issueId = newId();
    await createIssue(as(owner), ws, {
      id: issueId,
      teamId: secret,
      title: "Hidden work",
      description: null,
      stateId: null,
      assigneeId: null,
      priority: 0,
      estimate: null,
      labelIds: [],
      parentId: null,
      dueDate: null,
    } as Parameters<typeof createIssue>[2]);
    const since = await head();
    const spec = await doc(owner, {
      id: newId(),
      title: "Spec",
      place: { container: "issue", issueId },
    });
    expect(spec).toMatchObject({ container: "issue", issueId });
    expect((await actionsSince(since)).find((a) => a.startsWith("document:I:"))).toContain(
      `team:${secret}`,
    );
    expect((await visible(owner)).has(spec.id)).toBe(true);
    expect((await visible(member)).has(spec.id)).toBe(false);

    const goal = await createInitiative(as(owner), ws, { id: newId(), name: `Goal ${tag}` });
    const brief = await doc(member, {
      id: newId(),
      title: "Brief",
      place: { container: "initiative", initiativeId: goal.id },
    });
    expect((await visible(owner)).has(brief.id)).toBe(true);
    expect((await visible(guest)).has(brief.id)).toBe(false);
    await expect(
      doc(guest, {
        id: newId(),
        title: "x",
        place: { container: "initiative", initiativeId: goal.id },
      }),
    ).rejects.toMatchObject({ code: expect.stringMatching(/forbidden|not_found/) });
  });

  it("nests pages up to five levels and resolves them through the root", async () => {
    const root = await doc(owner, {
      id: newId(),
      title: "L1",
      place: { container: "team", teamId: eng },
    });
    let parent = root.id;
    for (let level = 2; level <= 5; level++)
      parent = (await doc(member, { id: newId(), title: `L${level}`, parentId: parent })).id;
    const deepest = await loadDocument(db, ws, parent);
    expect(deepest?.doc).toMatchObject({
      depth: 5,
      rootId: root.id,
      container: "team",
      teamId: eng,
    });
    await expect(doc(owner, { id: newId(), title: "L6", parentId: parent })).rejects.toMatchObject({
      code: "validation",
    });
  });

  it("moves subtrees, rewriting root and depth, and refuses cycles and too-deep trees", async () => {
    const a = await doc(owner, { id: newId(), title: "A" });
    const b = await doc(owner, { id: newId(), title: "B", parentId: a.id });
    const c = await doc(owner, { id: newId(), title: "C", parentId: b.id });
    const other = await doc(owner, {
      id: newId(),
      title: "Other",
      place: { container: "workspace" },
    });

    await expect(moveDocument(as(owner), ws, a.id, { parentId: c.id })).rejects.toMatchObject({
      code: "validation",
    });
    // B (with C) goes under the workspace document: both now resolve through it.
    const since = await head();
    const moved = await moveDocument(as(owner), ws, b.id, { parentId: other.id });
    expect(moved).toMatchObject({
      rootId: other.id,
      depth: 2,
      parentId: other.id,
      container: "workspace",
    });
    expect((await loadDocument(db, ws, c.id))?.doc).toMatchObject({ rootId: other.id, depth: 3 });
    const acts = await actionsSince(since);
    // Leaves A's (personal) groups only where the new groups don't already cover it.
    expect(acts).toContain(`document:I:wsm:${ws},user:${owner}`);
    expect((await visible(member)).has(other.id)).toBe(true);

    // Taken back out to the top: a tree of its own, owned by the mover, back in My documents.
    const out = await moveDocument(as(member), ws, b.id, {
      parentId: null,
      place: { container: "personal" },
    });
    expect(out).toMatchObject({ rootId: b.id, depth: 1, ownerId: member, container: "personal" });
    expect((await loadDocument(db, ws, c.id))?.doc).toMatchObject({ rootId: b.id, depth: 2 });

    // A four-level tree can't go under a level-2 page.
    const deep = await doc(owner, { id: newId(), title: "D1" });
    let p = deep.id;
    for (let i = 2; i <= 4; i++)
      p = (await doc(owner, { id: newId(), title: `D${i}`, parentId: p })).id;
    const host = await doc(owner, { id: newId(), title: "H" });
    const host2 = await doc(owner, { id: newId(), title: "H2", parentId: host.id });
    await expect(
      moveDocument(as(owner), ws, deep.id, { parentId: host2.id }),
    ).rejects.toMatchObject({
      code: "validation",
    });
  });

  it("only the owner moves or deletes a whole tree", async () => {
    const wide = await doc(owner, {
      id: newId(),
      title: "Wide",
      place: { container: "workspace" },
    });
    const page = await doc(member, { id: newId(), title: "Page", parentId: wide.id });
    await expect(deleteDocument(as(member), ws, wide.id)).rejects.toMatchObject({
      code: "forbidden",
    });
    await expect(
      moveDocument(as(member), ws, wide.id, { parentId: null, place: { container: "personal" } }),
    ).rejects.toMatchObject({ code: "forbidden" });
    // Pages are fair game for editors.
    await deleteDocument(as(member), ws, page.id);
  });

  it("soft-deletes a subtree, restores it, and purges it for good", async () => {
    const top = await doc(owner, { id: newId(), title: "Top" });
    const kid = await doc(owner, { id: newId(), title: "Kid", parentId: top.id });
    await db
      .insert(schema.richDoc)
      .values({ name: `document:${kid.id}:body`, workspaceId: ws, state: new Uint8Array([0, 0]) });
    await deleteDocument(as(owner), ws, top.id);
    expect(await loadDocument(db, ws, kid.id)).toBeNull();
    expect((await visible(owner)).has(top.id)).toBe(false);
    await expect(restoreDocument(as(owner), ws, kid.id)).rejects.toMatchObject({
      code: "conflict",
    });
    await restoreDocument(as(owner), ws, top.id);
    expect((await loadDocument(db, ws, kid.id))?.doc.deletedAt).toBeNull();

    await deleteDocument(as(owner), ws, top.id);
    expect(await purgeDocument(db, ws, top.id)).toBe(true);
    const left = await db.select().from(schema.document).where(eq(schema.document.rootId, top.id));
    expect(left).toEqual([]);
    const body = await db
      .select()
      .from(schema.richDoc)
      .where(eq(schema.richDoc.name, `document:${kid.id}:body`));
    expect(body).toEqual([]);
  });

  it("link access reaches members who open the link, never guests", async () => {
    const d = await doc(owner, { id: newId(), title: "Linked" });
    await expect(recordDocumentView(as(member), ws, d.id, { viaLink: true })).rejects.toMatchObject(
      {
        code: "not_found",
      },
    );
    await db
      .update(schema.document)
      .set({ linkAccess: "view" })
      .where(eq(schema.document.id, d.id));
    const since = await head();
    await recordDocumentView(as(member), ws, d.id, { viaLink: true });
    expect(await actionsSince(since)).toEqual([
      `document_view:I:user:${member}`,
      `document:I:user:${member}`,
    ]);
    const actor = await loadActor(db, ws, member);
    expect((await requireDocument(db, actor, d.id, "view")).access).toBe("view");
    await expect(requireDocument(db, actor, d.id, "edit")).rejects.toMatchObject({
      code: "forbidden",
    });
    expect((await visible(member)).has(d.id)).toBe(true);
    expect(await richDocAccess(db, member, { kind: "document", id: d.id })).toMatchObject({
      canWrite: false,
    });
    await expect(recordDocumentView(as(guest), ws, d.id, { viaLink: true })).rejects.toMatchObject({
      code: "not_found",
    });
  });

  it("duplicates a page with its body, and pins per person", async () => {
    const d = await doc(owner, { id: newId(), title: "Spec", place: { container: "workspace" } });
    await db.insert(schema.richDoc).values({
      name: `document:${d.id}:body`,
      workspaceId: ws,
      state: Buffer.from(
        jsonToYUpdate({
          type: "doc",
          content: [{ type: "paragraph", content: [{ type: "text", text: "The body" }] }],
        }),
      ),
    });
    const copy = await duplicateDocument(as(member), ws, d.id, { id: newId() });
    expect(copy).toMatchObject({ title: "Spec (copy)", ownerId: member, rootId: copy.id });
    const [body] = await db
      .select()
      .from(schema.richDoc)
      .where(eq(schema.richDoc.name, `document:${copy.id}:body`));
    expect(yStateToMarkdown(body?.state ?? new Uint8Array()).trim()).toBe("The body");

    const pin = await pinDocument(as(member), ws, d.id, { id: newId() });
    expect((await pinDocument(as(member), ws, d.id, { id: newId() })).id).toBe(pin.id);
    await unpinDocument(as(member), ws, d.id);
    const pins = await db
      .select()
      .from(schema.documentPin)
      .where(eq(schema.documentPin.userId, member));
    expect(pins).toEqual([]);
  });

  it("favorites documents the viewer can open, and reorders pins", async () => {
    const mine = await doc(owner, { id: newId(), title: "Fav" });
    const fav = await createFavorite(as(owner), ws, {
      id: newId(),
      target: { kind: "document", documentId: mine.id },
    });
    expect(fav).toMatchObject({ kind: "document", documentId: mine.id });
    await expect(
      createFavorite(as(member), ws, {
        id: newId(),
        target: { kind: "document", documentId: mine.id },
      }),
    ).rejects.toMatchObject({ code: "not_found" });

    const a = await pinDocument(as(owner), ws, mine.id, { id: newId() });
    const moved = await updateDocumentPin(as(owner), ws, a.id, { sortOrder: -5 });
    expect(moved.sortOrder).toBe(-5);
    await expect(updateDocumentPin(as(member), ws, a.id, { sortOrder: 3 })).rejects.toMatchObject({
      code: "not_found",
    });
  });

  it("retention purges trees deleted over 30 days ago and tells replicas", async () => {
    const old = await doc(owner, { id: newId(), title: "Old" });
    const oldPage = await doc(owner, { id: newId(), title: "Old page", parentId: old.id });
    const fresh = await doc(owner, { id: newId(), title: "Fresh" });
    const fav = await createFavorite(as(owner), ws, {
      id: newId(),
      target: { kind: "document", documentId: old.id },
    });
    await deleteDocument(as(owner), ws, old.id);
    await deleteDocument(as(owner), ws, fresh.id);
    const longAgo = new Date(Date.now() - 31 * 86_400_000);
    await db
      .update(schema.document)
      .set({ deletedAt: longAgo })
      .where(eq(schema.document.rootId, old.id));

    const since = await head();
    expect(await purgeDeletedDocuments(db, { workspaceId: ws })).toBe(1);
    const left = await db
      .select({ id: schema.document.id })
      .from(schema.document)
      .where(eq(schema.document.workspaceId, ws));
    const ids = left.map((r) => r.id);
    expect(ids).not.toContain(old.id);
    expect(ids).not.toContain(oldPage.id);
    expect(ids).toContain(fresh.id);
    expect(await actionsSince(since)).toContain(`favorite:D:user:${owner}`);
    expect(await db.select().from(schema.favorite).where(eq(schema.favorite.id, fav.id))).toEqual(
      [],
    );
  });
});
