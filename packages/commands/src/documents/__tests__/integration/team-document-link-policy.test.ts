import { createDb, runMigrations, schema } from "@clyra/db";
import { newId } from "@clyra/domain";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createDocument,
  getDocument,
  recordDocumentView,
  setDocumentLinkAccess,
  updateTeamDocumentSharing,
} from "../../../index.ts";
import { aWorld, outcome, type Person, type World } from "../../../testing/index.ts";

const url = process.env.DATABASE_URL ?? "";

describe.skipIf(!url)("Teams: who may share team documents by link", () => {
  const { db, pool } = createDb(url || "postgres://unused");
  let world: World;
  let teammate: Person;
  let linkViewer: Person;
  let teamId = "";

  const aTeamDocument = async (title: string) =>
    (
      await createDocument(teammate.as, world.workspaceId, {
        id: newId(),
        title,
        place: { container: "team", teamId },
      })
    ).id;
  const setLink = (by: Person, documentId: string, linkAccess: "view" | "edit") =>
    setDocumentLinkAccess(by.as, world.workspaceId, documentId, { linkAccess });
  const openLink = (by: Person, documentId: string) =>
    recordDocumentView(by.as, world.workspaceId, documentId, { viaLink: true });
  const teamSharing = (by: Person, input: Parameters<typeof updateTeamDocumentSharing>[3]) =>
    updateTeamDocumentSharing(by.as, world.workspaceId, teamId, input);

  beforeAll(async () => {
    await runMigrations(url);
    world = await aWorld(db, "Links");
    teammate = await world.aPerson("Teammate", "member");
    linkViewer = await world.aPerson("Viewer", "member");
    // A private team: the owner (team owner) and a teammate
    teamId = (await world.aTeam("Core", "COR")).id;
    await db.update(schema.team).set({ private: true }).where(eq(schema.team.id, teamId));
    await db
      .insert(schema.teamMember)
      .values({ workspaceId: world.workspaceId, teamId, principalId: teammate.id });
  });
  afterAll(() => pool.end());

  it("refuses a teammate who isn't a team owner changing the policy", async () => {
    expect(await outcome(teamSharing(teammate, { docLinkSharing: false }))).toBe("forbidden");
  });

  describe("turning link sharing off for the team", () => {
    // Given a team document a non-teammate opened through its view link
    let d = "";
    let head = 0;

    beforeAll(async () => {
      d = await aTeamDocument("Design");
      await setLink(teammate, d, "view");
      await openLink(linkViewer, d);
      expect((await getDocument(linkViewer.as, world.workspaceId, d)).access).toBe("view");
      // When a team owner turns link sharing off
      head = await world.syncHead();
      expect((await teamSharing(world.owner, { docLinkSharing: false })).docLinkSharing).toBe(
        false,
      );
    });
    afterAll(() => teamSharing(world.owner, { docLinkSharing: true }));

    it("withdraws link viewers from the document", async () => {
      expect(await outcome(getDocument(linkViewer.as, world.workspaceId, d))).toBe("not_found");
    });

    it("removes the document from link viewers' replicas", async () => {
      const synced = await world.syncedSince(head);
      expect(
        synced.some(
          (a) =>
            a.modelId === d && a.action === "D" && a.syncGroups.includes(`user:${linkViewer.id}`),
        ),
      ).toBe(true);
    });

    it("refuses raising the document's link access while sharing is off", async () => {
      expect(await outcome(setLink(teammate, d, "edit"))).toBe("forbidden");
    });

    it("treats the link as missing for new openers", async () => {
      expect(await outcome(openLink(linkViewer, d))).toBe("not_found");
    });

    it("gives link viewers the document back when sharing is turned on again", async () => {
      await teamSharing(world.owner, { docLinkSharing: true });
      expect((await getDocument(linkViewer.as, world.workspaceId, d)).access).toBe("view");
    });
  });

  describe("'owners' only", () => {
    beforeAll(() => teamSharing(world.owner, { docLinkSharers: "owners" }));

    it("refuses a teammate sharing a team document by link", async () => {
      const d = await aTeamDocument("Roadmap");
      expect(await outcome(setLink(teammate, d, "view"))).toBe("forbidden");
    });

    it("lets a team owner share it by link", async () => {
      const d = await aTeamDocument("Plan");
      await expect(setLink(world.owner, d, "view")).resolves.toEqual({ linkAccess: "view" });
    });
  });
});
