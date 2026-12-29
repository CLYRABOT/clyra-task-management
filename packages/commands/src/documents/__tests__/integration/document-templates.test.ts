import { createDb, runMigrations, schema } from "@clyra/db";
import { newId } from "@clyra/domain";
import { yStateToMarkdown } from "@clyra/richtext";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createDocument,
  createDocumentTemplate,
  deleteDocumentTemplate,
  listDocumentTemplates,
  updateDocumentTemplate,
} from "../../../index.ts";
import { aWorld, outcome, type Person, type World } from "../../../testing/index.ts";

const url = process.env.DATABASE_URL ?? "";

/** A template body: a heading with the given text, then a placeholder paragraph. */
const body = (text: string) => ({
  type: "doc" as const,
  content: [
    { type: "heading", attrs: { level: 2 }, content: [{ type: "text", text }] },
    { type: "paragraph", content: [{ type: "text", text: "Fill this in" }] },
  ],
});

describe.skipIf(!url)("Documents: templates", () => {
  const { db, pool } = createDb(url || "postgres://unused");
  let world: World;
  let member: Person;
  let guest: Person;
  let privateTeamId = "";

  const aTemplate = (by: Person, input: Omit<Parameters<typeof createDocumentTemplate>[2], "id">) =>
    createDocumentTemplate(by.as, world.workspaceId, { id: newId(), ...input });
  const templateNames = async (who: Person) =>
    (await listDocumentTemplates(who.as, world.workspaceId)).map((t) => t.name);

  beforeAll(async () => {
    await runMigrations(url);
    world = await aWorld(db, "Templates");
    member = await world.aPerson("Member", "member");
    guest = await world.aPerson("Guest", "guest");
    // A private team only the owner is in
    privateTeamId = (await world.aTeam("Secret", "SEC")).id;
    await db.update(schema.team).set({ private: true }).where(eq(schema.team.id, privateTeamId));
  });
  afterAll(() => pool.end());

  describe("who sees which templates", () => {
    // Given a member's workspace template and the owner's template in the private team
    let specId = "";
    beforeAll(async () => {
      specId = (await aTemplate(member, { name: "Spec", icon: "📐", body: body("Goals") })).id;
      await aTemplate(world.owner, {
        teamId: privateTeamId,
        name: "Secret plan",
        body: body("Hush"),
      });
    });

    it("shows a private team's templates only to its members", async () => {
      expect(await templateNames(world.owner)).toEqual(["Secret plan", "Spec"]);
      expect(await templateNames(member)).toEqual(["Spec"]);
    });

    it("shows guests no templates", async () => {
      expect(await templateNames(guest)).toEqual([]);
    });

    it("lets an admin rename a member's template", async () => {
      const renamed = await updateDocumentTemplate(world.owner.as, world.workspaceId, specId, {
        name: "Tech spec",
      });
      expect(renamed.name).toBe("Tech spec");
    });

    it("treats a template as missing when a guest edits it", async () => {
      expect(
        await outcome(updateDocumentTemplate(guest.as, world.workspaceId, specId, { name: "x" })),
      ).toBe("not_found");
    });
  });

  it("refuses a guest creating a template", async () => {
    expect(await outcome(aTemplate(guest, { name: "Nope", body: body("x") }))).toBe("forbidden");
  });

  it("treats a private team as missing when an outsider adds a template to it", async () => {
    expect(
      await outcome(aTemplate(member, { teamId: privateTeamId, name: "Peek", body: body("x") })),
    ).toBe("not_found");
  });

  describe("a document made from a template", () => {
    // Given a Retro template, and a workspace document made from it
    let templateId = "";
    let documentId = "";
    let icon: string | null = null;

    beforeAll(async () => {
      templateId = (
        await aTemplate(member, { name: "Retro", icon: "🔁", body: body("What went well") })
      ).id;
      const d = await createDocument(member.as, world.workspaceId, {
        id: newId(),
        title: "Sprint 4 retro",
        place: { container: "workspace" },
        templateId,
      });
      documentId = d.id;
      icon = d.icon;
    });

    it("takes the template's icon", () => {
      expect(icon).toBe("🔁");
    });

    it("starts with the template's body", async () => {
      const [rich] = await db
        .select()
        .from(schema.richDoc)
        .where(eq(schema.richDoc.name, `document:${documentId}:body`));
      expect(yStateToMarkdown(rich?.state ?? new Uint8Array())).toContain("## What went well");
    });

    it("starts with the template's text as its markdown copy", async () => {
      const [row] = await db
        .select()
        .from(schema.document)
        .where(eq(schema.document.id, documentId));
      expect(row?.contentMd).toContain("Fill this in");
    });

    it("treats a deleted template as missing", async () => {
      await deleteDocumentTemplate(member.as, world.workspaceId, templateId);
      expect(
        await outcome(
          createDocument(member.as, world.workspaceId, { id: newId(), title: "x", templateId }),
        ),
      ).toBe("not_found");
    });
  });
});
