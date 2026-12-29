import { createDb, runMigrations, schema } from "@clyra/db";
import { type DocumentPlace, documentSlug, documentSlugId, newId } from "@clyra/domain";
import { jsonToYUpdate } from "@clyra/richtext";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createDocument,
  createTeam,
  createWorkspace,
  getPublicDocument,
  listPublicDocuments,
  publishDocument,
  saveRichDoc,
  unpublishDocument,
  updateDocumentSharing,
} from "../../../index.ts";

const url = process.env.DATABASE_URL ?? "";

describe.skipIf(!url)("document publishing", () => {
  const { db, pool } = createDb(url || "postgres://unused");
  const tag = `${Date.now()}${Math.floor(Math.random() * 1e4)}`;
  let owner = "";
  let member = "";
  let guest = "";
  let ws = "";
  let open = "";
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
  const doc = async (who: string, place: DocumentPlace, title = "Doc") =>
    (await createDocument(as(who), ws, { id: newId(), title, place })).id;
  const audits = async (type: string, documentId: string) =>
    (
      await db
        .select({ data: schema.auditEntry.metadata })
        .from(schema.auditEntry)
        .where(and(eq(schema.auditEntry.workspaceId, ws), eq(schema.auditEntry.type, type)))
    ).filter((r) => (r.data as { documentId?: string } | null)?.documentId === documentId);

  beforeAll(async () => {
    await runMigrations(url);
    owner = await makeUser("owner");
    member = await makeUser("member");
    guest = await makeUser("guest");
    ws =
      (await createWorkspace(as(owner), { name: "Pub", urlKey: `pub-${tag}`, logoUrl: null }))
        ?.id ?? "";
    for (const [p, role] of [
      [member, "member"],
      [guest, "guest"],
    ] as const)
      await db.insert(schema.member).values({ id: newId(), workspaceId: ws, principalId: p, role });
    open = (await createTeam(as(member), ws, { name: "Open", key: "OPN" })).id;
    secret = (await createTeam(as(owner), ws, { name: "Secret", key: "SEC" })).id;
    await db.update(schema.team).set({ private: true }).where(eq(schema.team.id, secret));
  });
  afterAll(async () => {
    await pool.end();
  });

  it("editors publish team documents; workspace documents need an admin by default", async () => {
    const teamDoc = await doc(member, { container: "team", teamId: open }, "Team plan");
    expect(await publishDocument(as(member), ws, teamDoc)).toMatchObject({ publicAccess: "view" });
    expect(await audits("document.published", teamDoc)).toHaveLength(1);

    const wsDoc = await doc(member, { container: "workspace" }, "Handbook");
    await expect(publishDocument(as(member), ws, wsDoc)).rejects.toMatchObject({
      code: "forbidden",
    });
    await publishDocument(as(owner), ws, wsDoc);

    const links = await listPublicDocuments(as(owner), ws);
    expect(links.map((l) => [l.title, l.publishedBy, l.paused])).toEqual(
      expect.arrayContaining([
        ["Team plan", member, null],
        ["Handbook", owner, null],
      ]),
    );
    await expect(listPublicDocuments(as(member), ws)).rejects.toMatchObject({
      code: "forbidden",
    });
  });

  it("only documents every member can see may be published, and never by guests", async () => {
    const mine = await doc(member, { container: "personal" });
    await expect(publishDocument(as(member), ws, mine)).rejects.toMatchObject({
      code: "forbidden",
    });
    const hidden = await doc(owner, { container: "team", teamId: secret });
    await expect(publishDocument(as(owner), ws, hidden)).rejects.toMatchObject({
      code: "forbidden",
    });
    const guestOwn = await doc(guest, { container: "personal" });
    await expect(publishDocument(as(guest), ws, guestOwn)).rejects.toMatchObject({
      code: "forbidden",
    });
  });

  it("a 'nobody' policy pauses existing links until it's lifted; admins revoke", async () => {
    const d = await doc(member, { container: "team", teamId: open }, "Paused one");
    await publishDocument(as(member), ws, d);
    await expect(
      updateDocumentSharing(as(member), ws, { documentPublish: "nobody" }),
    ).rejects.toMatchObject({ code: "forbidden" });
    const off = await updateDocumentSharing(as(owner), ws, { documentPublish: "nobody" });
    expect(off).toMatchObject({ documentPublish: "nobody", workspaceDocumentPublish: "admins" });
    const paused = (await listPublicDocuments(as(owner), ws)).find((l) => l.id === d);
    expect(paused?.paused).toBe("Publishing is turned off");
    const another = await doc(member, { container: "team", teamId: open });
    await expect(publishDocument(as(member), ws, another)).rejects.toMatchObject({
      code: "forbidden",
    });

    await updateDocumentSharing(as(owner), ws, { documentPublish: "editors" });
    expect((await listPublicDocuments(as(owner), ws)).find((l) => l.id === d)?.paused).toBeNull();

    // A team going private pauses its links too; an admin can still revoke from the list.
    await db.update(schema.team).set({ private: true }).where(eq(schema.team.id, open));
    expect((await listPublicDocuments(as(owner), ws)).find((l) => l.id === d)?.paused).toBe(
      "Not visible to every member",
    );
    await unpublishDocument(as(owner), ws, d);
    await db.update(schema.team).set({ private: false }).where(eq(schema.team.id, open));
    expect((await listPublicDocuments(as(owner), ws)).some((l) => l.id === d)).toBe(false);
    expect(await audits("document.unpublished", d)).toHaveLength(1);
    const [types] = await db
      .select({ n: schema.auditEntry.id })
      .from(schema.auditEntry)
      .where(
        and(
          eq(schema.auditEntry.workspaceId, ws),
          eq(schema.auditEntry.type, "document.sharing_changed"),
        ),
      );
    expect(types).toBeDefined();
  });

  it("visitors get a published page without people, comments or private links", async () => {
    const key = `pub-${tag}`;
    const shortOf = (id: string) => documentSlugId(documentSlug({ id, title: "" }));
    const root = await doc(member, { container: "team", teamId: open }, "Guide");
    const secretDoc = await doc(owner, { container: "team", teamId: secret }, "Hush");
    const page = (
      await createDocument(as(member), ws, {
        id: newId(),
        title: "Chapter",
        place: { container: "team", teamId: open },
        parentId: root,
      })
    ).id;
    await saveRichDoc(as(member), {
      name: `document:${root}:body`,
      workspaceId: ws,
      state: jsonToYUpdate({
        type: "doc",
        content: [
          {
            type: "paragraph",
            content: [
              {
                type: "text",
                text: "Ask ",
                marks: [{ type: "commentThread", attrs: { threadId: newId() } }],
              },
              { type: "mention", attrs: { id: owner, label: "owner" } },
              { type: "text", text: " or see " },
              { type: "documentMention", attrs: { id: secretDoc, label: "Hush", href: "/x" } },
              { type: "text", text: " and " },
              { type: "documentMention", attrs: { id: page, label: "Chapter", href: "/y" } },
              { type: "text", text: " for " },
              {
                type: "entityMention",
                attrs: { kind: "issue", id: newId(), label: "ENG-7", href: "/z/issue/ENG-7" },
              },
              {
                type: "entityMention",
                attrs: { kind: "project", id: newId(), label: "Secret launch", href: "/p" },
              },
            ],
          },
        ],
      }),
    });
    await expect(getPublicDocument(db, key, shortOf(root))).rejects.toMatchObject({
      code: "not_found",
    });
    await publishDocument(as(member), ws, root);

    const pub = await getPublicDocument(db, key, shortOf(root));
    expect(pub).toMatchObject({
      title: "Guide",
      ancestors: [],
      pages: [{ id: page, title: "Chapter" }],
    });
    const text = JSON.stringify(pub.body);
    expect(text).not.toContain("commentThread");
    expect(text).not.toContain(owner);
    expect(text).not.toContain("Hush");
    expect(text).toContain("@owner");
    expect(text).toContain("Private document");
    expect(text).toContain("ENG-7");
    expect(text).not.toContain("Secret launch");
    expect(text).not.toContain("/z/issue");
    expect(text).toContain("Private project");
    expect(text).toContain(`/${key}/document/chapter-`);
    expect((await getPublicDocument(db, key, shortOf(page))).ancestors).toEqual([
      { id: root, title: "Guide", icon: null },
    ]);
    await expect(getPublicDocument(db, "nope", shortOf(root))).rejects.toMatchObject({
      code: "not_found",
    });

    // A paused policy hides it; revoking and publishing again brings the same URL back.
    await updateDocumentSharing(as(owner), ws, { documentPublish: "nobody" });
    await expect(getPublicDocument(db, key, shortOf(page))).rejects.toMatchObject({
      code: "not_found",
    });
    await updateDocumentSharing(as(owner), ws, { documentPublish: "editors" });
    await unpublishDocument(as(member), ws, root);
    await expect(getPublicDocument(db, key, shortOf(root))).rejects.toMatchObject({
      code: "not_found",
    });
    await publishDocument(as(member), ws, root);
    expect((await getPublicDocument(db, key, shortOf(root))).id).toBe(root);
  });
});
