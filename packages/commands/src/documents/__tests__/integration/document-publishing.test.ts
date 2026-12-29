import { createDb, runMigrations, schema } from "@clyra/db";
import { type DocumentPlace, documentSlug, documentSlugId, newId } from "@clyra/domain";
import { jsonToYUpdate } from "@clyra/richtext";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createDocument,
  getPublicDocument,
  listPublicDocuments,
  publishDocument,
  saveRichDoc,
  unpublishDocument,
  updateDocumentSharing,
} from "../../../index.ts";
import { aWorld, outcome, type Person } from "../../../testing/index.ts";

const url = process.env.DATABASE_URL ?? "";

describe.skipIf(!url)("Documents: publishing to the web", () => {
  const { db, pool } = createDb(url || "postgres://unused");
  afterAll(() => pool.end());

  /**
   * A workspace with a member, a guest, an open team the member made and a private team only the
   * owner is in. Policies are workspace-wide, so each part below gets its own.
   */
  async function aPublishingWorld() {
    const world = await aWorld(db, "Pub");
    const member = await world.aPerson("Member", "member");
    const guest = await world.aPerson("Guest", "guest");
    const openTeamId = (await world.aTeam("Open", "OPN", member)).id;
    const privateTeamId = (await world.aTeam("Secret", "SEC")).id;
    await db.update(schema.team).set({ private: true }).where(eq(schema.team.id, privateTeamId));
    const aDocument = async (by: Person, place: DocumentPlace, title = "Doc", parentId?: string) =>
      (await createDocument(by.as, world.workspaceId, { id: newId(), title, place, parentId })).id;
    const publish = (by: Person, id: string) => publishDocument(by.as, world.workspaceId, id);
    const links = () => listPublicDocuments(world.owner.as, world.workspaceId);
    const policy = (by: Person, input: Parameters<typeof updateDocumentSharing>[2]) =>
      updateDocumentSharing(by.as, world.workspaceId, input);
    const audits = async (type: string, documentId?: string) =>
      (
        await db
          .select({ data: schema.auditEntry.metadata })
          .from(schema.auditEntry)
          .where(
            and(
              eq(schema.auditEntry.workspaceId, world.workspaceId),
              eq(schema.auditEntry.type, type),
            ),
          )
      ).filter(
        (r) =>
          documentId === undefined ||
          (r.data as { documentId?: string } | null)?.documentId === documentId,
      );
    return {
      world,
      member,
      guest,
      openTeamId,
      privateTeamId,
      aDocument,
      publish,
      links,
      policy,
      audits,
    };
  }
  type PublishingWorld = Awaited<ReturnType<typeof aPublishingWorld>>;

  beforeAll(() => runMigrations(url));

  describe("who may publish", () => {
    let w: PublishingWorld;
    let teamDoc = "";
    let handbook = "";
    beforeAll(async () => {
      w = await aPublishingWorld();
      teamDoc = await w.aDocument(
        w.member,
        { container: "team", teamId: w.openTeamId },
        "Team plan",
      );
      handbook = await w.aDocument(w.member, { container: "workspace" }, "Handbook");
    });

    it("lets an editor publish a team document", async () => {
      expect(await w.publish(w.member, teamDoc)).toMatchObject({ publicAccess: "view" });
    });

    it("records publishing in the audit log", async () => {
      expect(await w.audits("document.published", teamDoc)).toHaveLength(1);
    });

    it("leaves publishing workspace documents to admins by default", async () => {
      expect(await outcome(w.publish(w.member, handbook))).toBe("forbidden");
      expect(await outcome(w.publish(w.world.owner, handbook))).toBe("ok");
    });

    it("lists the public links for admins, with who published them", async () => {
      const links = await w.links();
      expect(links.map((l) => [l.title, l.publishedBy, l.paused])).toEqual(
        expect.arrayContaining([
          ["Team plan", w.member.id, null],
          ["Handbook", w.world.owner.id, null],
        ]),
      );
    });

    it("refuses a member listing the public links", async () => {
      expect(await outcome(listPublicDocuments(w.member.as, w.world.workspaceId))).toBe(
        "forbidden",
      );
    });

    it("refuses publishing a personal document", async () => {
      const mine = await w.aDocument(w.member, { container: "personal" });
      expect(await outcome(w.publish(w.member, mine))).toBe("forbidden");
    });

    it("refuses publishing a private team's document, even for an admin", async () => {
      const hidden = await w.aDocument(w.world.owner, {
        container: "team",
        teamId: w.privateTeamId,
      });
      expect(await outcome(w.publish(w.world.owner, hidden))).toBe("forbidden");
    });

    it("refuses a guest publishing, even their own document", async () => {
      const guestOwn = await w.aDocument(w.guest, { container: "personal" });
      expect(await outcome(w.publish(w.guest, guestOwn))).toBe("forbidden");
    });
  });

  describe("the workspace publishing policy", () => {
    // Given a published team document, when an admin turns publishing off
    let w: PublishingWorld;
    let d = "";
    let off: Awaited<ReturnType<typeof updateDocumentSharing>>;
    const pausedOf = async (id: string) => (await w.links()).find((l) => l.id === id)?.paused;

    beforeAll(async () => {
      w = await aPublishingWorld();
      d = await w.aDocument(w.member, { container: "team", teamId: w.openTeamId }, "Paused one");
      await w.publish(w.member, d);
      off = await w.policy(w.world.owner, { documentPublish: "nobody" });
    });

    it("refuses a member changing the policy", async () => {
      expect(await outcome(w.policy(w.member, { documentPublish: "nobody" }))).toBe("forbidden");
    });

    it("keeps the workspace documents' rule when publishing is turned off", () => {
      expect(off).toMatchObject({ documentPublish: "nobody", workspaceDocumentPublish: "admins" });
    });

    it("records policy changes in the audit log", async () => {
      expect((await w.audits("document.sharing_changed")).length).toBeGreaterThan(0);
    });

    it("pauses existing links while publishing is off", async () => {
      expect(await pausedOf(d)).toBe("Publishing is turned off");
    });

    it("refuses publishing anything new while publishing is off", async () => {
      const another = await w.aDocument(w.member, { container: "team", teamId: w.openTeamId });
      expect(await outcome(w.publish(w.member, another))).toBe("forbidden");
    });

    it("resumes paused links when publishing is turned back on", async () => {
      await w.policy(w.world.owner, { documentPublish: "editors" });
      expect(await pausedOf(d)).toBeNull();
    });

    it("pauses a team's links when the team goes private", async () => {
      await db.update(schema.team).set({ private: true }).where(eq(schema.team.id, w.openTeamId));
      expect(await pausedOf(d)).toBe("Not visible to every member");
    });

    it("lets an admin revoke a paused link for good, and audits it", async () => {
      await unpublishDocument(w.world.owner.as, w.world.workspaceId, d);
      await db.update(schema.team).set({ private: false }).where(eq(schema.team.id, w.openTeamId));
      expect((await w.links()).some((l) => l.id === d)).toBe(false);
      expect(await w.audits("document.unpublished", d)).toHaveLength(1);
    });
  });

  describe("what visitors see", () => {
    // Given a published Guide with a Chapter subpage, whose body has a comment thread, a person,
    // a private document, the Chapter, an issue and a project in it
    let w: PublishingWorld;
    let key = "";
    let guide = "";
    let chapter = "";
    let beforePublishing = "";
    let pub: Awaited<ReturnType<typeof getPublicDocument>>;
    let bodyText = "";
    const shortOf = (id: string) => documentSlugId(documentSlug({ id, title: "" }));
    const visit = (id: string) => getPublicDocument(db, key, shortOf(id));

    beforeAll(async () => {
      w = await aPublishingWorld();
      const [ws] = await db
        .select({ urlKey: schema.workspace.urlKey })
        .from(schema.workspace)
        .where(eq(schema.workspace.id, w.world.workspaceId));
      key = ws?.urlKey ?? "";
      const open = { container: "team" as const, teamId: w.openTeamId };
      guide = await w.aDocument(w.member, open, "Guide");
      const hush = await w.aDocument(
        w.world.owner,
        { container: "team", teamId: w.privateTeamId },
        "Hush",
      );
      chapter = await w.aDocument(w.member, open, "Chapter", guide);
      await saveRichDoc(w.member.as, {
        name: `document:${guide}:body`,
        workspaceId: w.world.workspaceId,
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
                { type: "mention", attrs: { id: w.world.owner.id, label: "owner" } },
                { type: "text", text: " or see " },
                { type: "documentMention", attrs: { id: hush, label: "Hush", href: "/x" } },
                { type: "text", text: " and " },
                { type: "documentMention", attrs: { id: chapter, label: "Chapter", href: "/y" } },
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
      beforePublishing = await outcome(visit(guide));
      await w.publish(w.member, guide);
      pub = await visit(guide);
      bodyText = JSON.stringify(pub.body);
    });

    it("finds nothing before the page is published", () => {
      expect(beforePublishing).toBe("not_found");
    });

    it("shows the published page with its subpages", () => {
      expect(pub).toMatchObject({
        title: "Guide",
        ancestors: [],
        pages: [{ id: chapter, title: "Chapter" }],
      });
    });

    it("leaves out comment threads", () => {
      expect(bodyText).not.toContain("commentThread");
    });

    it("shows people by name only", () => {
      expect(bodyText).not.toContain(w.world.owner.id);
      expect(bodyText).toContain("@owner");
    });

    it("shows links to unpublished documents as 'Private document'", () => {
      expect(bodyText).not.toContain("Hush");
      expect(bodyText).toContain("Private document");
    });

    it("keeps an issue's identifier but not its link into the app", () => {
      expect(bodyText).toContain("ENG-7");
      expect(bodyText).not.toContain("/z/issue");
    });

    it("shows projects as 'Private project'", () => {
      expect(bodyText).not.toContain("Secret launch");
      expect(bodyText).toContain("Private project");
    });

    it("points links to published subpages at their public page", () => {
      expect(bodyText).toContain(`/${key}/document/chapter-`);
    });

    it("shows a subpage with the pages above it", async () => {
      expect((await visit(chapter)).ancestors).toEqual([{ id: guide, title: "Guide", icon: null }]);
    });

    it("finds nothing under another workspace's address", async () => {
      expect(await outcome(getPublicDocument(db, "nope", shortOf(guide)))).toBe("not_found");
    });

    it("hides published pages while publishing is turned off", async () => {
      await w.policy(w.world.owner, { documentPublish: "nobody" });
      expect(await outcome(visit(chapter))).toBe("not_found");
      await w.policy(w.world.owner, { documentPublish: "editors" });
    });

    it("hides a revoked page, and publishing it again brings back the same address", async () => {
      await unpublishDocument(w.member.as, w.world.workspaceId, guide);
      expect(await outcome(visit(guide))).toBe("not_found");
      await w.publish(w.member, guide);
      expect((await visit(guide)).id).toBe(guide);
    });
  });
});
