import { createDb, runMigrations, schema } from "@clyra/db";
import { newId } from "@clyra/domain";
import { and, eq, gt } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createDocument,
  createTeam,
  createWorkspace,
  getDocument,
  recordDocumentView,
  setDocumentLinkAccess,
  updateTeamDocumentSharing,
} from "../../../index.ts";

const url = process.env.DATABASE_URL ?? "";

describe.skipIf(!url)("team document link policy", () => {
  const { db, pool } = createDb(url || "postgres://unused");
  const tag = `${Date.now()}${Math.floor(Math.random() * 1e4)}`;
  let owner = "";
  let teammate = "";
  let outsider = "";
  let ws = "";
  let team = "";
  const as = (principalId: string) => ({ db, principalId });

  async function makeUser(name: string) {
    const id = newId();
    await db
      .insert(schema.user)
      .values({ id, name, username: id, email: `${name}.${tag}@example.com` });
    await db.insert(schema.principal).values({ id, kind: "user" });
    return id;
  }
  const lastSyncId = async () =>
    (
      await db
        .select({ id: schema.workspace.lastSyncId })
        .from(schema.workspace)
        .where(eq(schema.workspace.id, ws))
    )[0]?.id ?? 0;
  const actionsSince = async (since: number) =>
    db
      .select()
      .from(schema.syncAction)
      .where(and(eq(schema.syncAction.workspaceId, ws), gt(schema.syncAction.syncId, since)));

  beforeAll(async () => {
    await runMigrations(url);
    owner = await makeUser("owner");
    teammate = await makeUser("teammate");
    outsider = await makeUser("outsider");
    ws =
      (await createWorkspace(as(owner), { name: "Links", urlKey: `lnk-${tag}`, logoUrl: null }))
        ?.id ?? "";
    for (const p of [teammate, outsider])
      await db
        .insert(schema.member)
        .values({ id: newId(), workspaceId: ws, principalId: p, role: "member" });
    team = (await createTeam(as(owner), ws, { name: "Core", key: "COR" })).id;
    await db.update(schema.team).set({ private: true }).where(eq(schema.team.id, team));
    await db
      .insert(schema.teamMember)
      .values({ workspaceId: ws, teamId: team, principalId: teammate });
  });
  afterAll(async () => {
    await pool.end();
  });

  it("turning link sharing off withdraws link viewers, and back on returns them", async () => {
    const d = (
      await createDocument(as(teammate), ws, {
        id: newId(),
        title: "Design",
        place: { container: "team", teamId: team },
      })
    ).id;
    await setDocumentLinkAccess(as(teammate), ws, d, { linkAccess: "view" });
    await recordDocumentView(as(outsider), ws, d, { viaLink: true });
    expect((await getDocument(as(outsider), ws, d)).access).toBe("view");

    await expect(
      updateTeamDocumentSharing(as(teammate), ws, team, { docLinkSharing: false }),
    ).rejects.toMatchObject({ code: "forbidden" });

    const before = await lastSyncId();
    const off = await updateTeamDocumentSharing(as(owner), ws, team, { docLinkSharing: false });
    expect(off.docLinkSharing).toBe(false);
    await expect(getDocument(as(outsider), ws, d)).rejects.toMatchObject({ code: "not_found" });
    const actions = await actionsSince(before);
    expect(
      actions.some(
        (a) => a.modelId === d && a.action === "D" && a.syncGroups.includes(`user:${outsider}`),
      ),
    ).toBe(true);
    // The stored link access stays, but it can't be raised while sharing is off.
    await expect(
      setDocumentLinkAccess(as(teammate), ws, d, { linkAccess: "edit" }),
    ).rejects.toMatchObject({ code: "forbidden" });
    await expect(recordDocumentView(as(outsider), ws, d, { viaLink: true })).rejects.toMatchObject({
      code: "not_found",
    });

    await updateTeamDocumentSharing(as(owner), ws, team, { docLinkSharing: true });
    expect((await getDocument(as(outsider), ws, d)).access).toBe("view");
  });

  it("'owners' leaves link access to team owners and admins", async () => {
    const d = (
      await createDocument(as(teammate), ws, {
        id: newId(),
        title: "Roadmap",
        place: { container: "team", teamId: team },
      })
    ).id;
    await updateTeamDocumentSharing(as(owner), ws, team, { docLinkSharers: "owners" });
    await expect(
      setDocumentLinkAccess(as(teammate), ws, d, { linkAccess: "view" }),
    ).rejects.toMatchObject({ code: "forbidden" });
    await expect(setDocumentLinkAccess(as(owner), ws, d, { linkAccess: "view" })).resolves.toEqual({
      linkAccess: "view",
    });
  });
});
