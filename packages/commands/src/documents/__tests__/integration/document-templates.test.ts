import { createDb, runMigrations, schema } from "@clyra/db";
import { newId } from "@clyra/domain";
import { yStateToMarkdown } from "@clyra/richtext";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createDocument,
  createDocumentTemplate,
  createTeam,
  createWorkspace,
  deleteDocumentTemplate,
  listDocumentTemplates,
  updateDocumentTemplate,
} from "../../../index.ts";

const url = process.env.DATABASE_URL ?? "";

const body = (text: string) => ({
  type: "doc" as const,
  content: [
    { type: "heading", attrs: { level: 2 }, content: [{ type: "text", text }] },
    { type: "paragraph", content: [{ type: "text", text: "Fill this in" }] },
  ],
});

describe.skipIf(!url)("document templates", () => {
  const { db, pool } = createDb(url || "postgres://unused");
  const tag = `${Date.now()}${Math.floor(Math.random() * 1e4)}`;
  let owner = "";
  let member = "";
  let guest = "";
  let ws = "";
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
  const names = async (who: string) =>
    (await listDocumentTemplates(as(who), ws)).map((t) => t.name);

  beforeAll(async () => {
    await runMigrations(url);
    owner = await makeUser("owner");
    member = await makeUser("member");
    guest = await makeUser("guest");
    ws =
      (await createWorkspace(as(owner), { name: "Tpl", urlKey: `tpl-${tag}`, logoUrl: null }))
        ?.id ?? "";
    for (const [p, role] of [
      [member, "member"],
      [guest, "guest"],
    ] as const)
      await db.insert(schema.member).values({ id: newId(), workspaceId: ws, principalId: p, role });
    secret = (await createTeam(as(owner), ws, { name: "Secret", key: "SEC" })).id;
    await db.update(schema.team).set({ private: true }).where(eq(schema.team.id, secret));
  });
  afterAll(async () => {
    await pool.end();
  });

  it("workspace templates are for members; a private team's only for its members", async () => {
    const spec = await createDocumentTemplate(as(member), ws, {
      id: newId(),
      name: "Spec",
      icon: "📐",
      body: body("Goals"),
    });
    await createDocumentTemplate(as(owner), ws, {
      id: newId(),
      teamId: secret,
      name: "Secret plan",
      body: body("Hush"),
    });
    expect(await names(owner)).toEqual(["Secret plan", "Spec"]);
    expect(await names(member)).toEqual(["Spec"]);
    expect(await names(guest)).toEqual([]);
    await expect(
      createDocumentTemplate(as(guest), ws, { id: newId(), name: "Nope", body: body("x") }),
    ).rejects.toMatchObject({ code: "forbidden" });
    await expect(
      createDocumentTemplate(as(member), ws, {
        id: newId(),
        teamId: secret,
        name: "Peek",
        body: body("x"),
      }),
    ).rejects.toMatchObject({ code: "not_found" });

    const renamed = await updateDocumentTemplate(as(owner), ws, spec.id, { name: "Tech spec" });
    expect(renamed.name).toBe("Tech spec");
    await expect(
      updateDocumentTemplate(as(guest), ws, spec.id, { name: "x" }),
    ).rejects.toMatchObject({ code: "not_found" });
  });

  it("a document made from a template starts with its body and icon", async () => {
    const t = await createDocumentTemplate(as(member), ws, {
      id: newId(),
      name: "Retro",
      icon: "🔁",
      body: body("What went well"),
    });
    const d = await createDocument(as(member), ws, {
      id: newId(),
      title: "Sprint 4 retro",
      place: { container: "workspace" },
      templateId: t.id,
    });
    expect(d.icon).toBe("🔁");
    const [rich] = await db
      .select()
      .from(schema.richDoc)
      .where(eq(schema.richDoc.name, `document:${d.id}:body`));
    expect(yStateToMarkdown(rich?.state ?? new Uint8Array())).toContain("## What went well");
    const [row] = await db.select().from(schema.document).where(eq(schema.document.id, d.id));
    expect(row?.contentMd).toContain("Fill this in");

    await deleteDocumentTemplate(as(member), ws, t.id);
    await expect(
      createDocument(as(member), ws, { id: newId(), title: "x", templateId: t.id }),
    ).rejects.toMatchObject({ code: "not_found" });
  });
});
