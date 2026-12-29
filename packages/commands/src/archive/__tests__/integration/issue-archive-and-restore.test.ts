import { createDb, runMigrations, schema } from "@clyra/db";
import { newId } from "@clyra/domain";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  archiveIssue,
  CommandError,
  createProject,
  deleteIssue,
  deleteProject,
  getTeamArchive,
  purgeDeletedItems,
  restoreIssue,
  restoreProject,
  unarchiveIssue,
  updateIssue,
} from "../../../index.ts";
import { aWorld, type World } from "../../../testing/index.ts";

const url = process.env.DATABASE_URL ?? "";
const DAY = 86_400_000;

describe.skipIf(!url)(
  "Team archive: archived issues, restoring and purging deleted items (T16)",
  () => {
    const { db, pool } = createDb(url || "postgres://unused");
    let world: World;
    let teamId = "";

    /** "ok", or the refusal as "code: message". */
    const refusal = (p: Promise<unknown>) =>
      p.then(
        () => "ok",
        (e: unknown) => (e instanceof CommandError ? `${e.code}: ${e.message}` : String(e)),
      );
    const anIssue = (title: string) => world.anIssue(teamId, { title });
    const rename = (issueId: string, title: string) =>
      updateIssue(world.owner.as, world.workspaceId, issueId, { title });
    const teamArchive = () => getTeamArchive(world.owner.as, world.workspaceId, teamId);
    const aDeletedProject = async () => {
      const project = await createProject(world.owner.as, world.workspaceId, {
        id: newId(),
        name: "Gone",
        teamIds: [teamId],
      });
      await deleteProject(world.owner.as, world.workspaceId, project.id);
      return project;
    };

    beforeAll(async () => {
      await runMigrations(url);
      world = await aWorld(db, "Arch");
      teamId = (await world.aTeam("Eng", "ENG")).id;
    });
    afterAll(() => pool.end());

    describe("archived issues", () => {
      it("makes an archived issue read-only", async () => {
        const issue = await anIssue("Old news");
        await archiveIssue(world.owner.as, world.workspaceId, issue.id);
        expect(await refusal(rename(issue.id, "No"))).toBe("conflict: Issue is archived");
      });

      it("lists an archived issue in the team archive", async () => {
        const issue = await anIssue("Shelved");
        await archiveIssue(world.owner.as, world.workspaceId, issue.id);
        expect((await teamArchive()).archivedIssues.map((i) => i.id)).toContain(issue.id);
      });

      it("makes an unarchived issue editable again", async () => {
        const issue = await anIssue("Back again");
        await archiveIssue(world.owner.as, world.workspaceId, issue.id);
        const back = await unarchiveIssue(world.owner.as, world.workspaceId, issue.id);
        expect(back.id).toBe(issue.id);
        expect(await refusal(rename(issue.id, "Yes"))).toBe("ok");
      });
    });

    describe("deleted items within 30 days", () => {
      it("lists deleted issues and projects in the team archive", async () => {
        const issue = await anIssue("Oops");
        await deleteIssue(world.owner.as, world.workspaceId, issue.id);
        const project = await aDeletedProject();
        const archive = await teamArchive();
        expect(archive.deletedIssues.map((i) => i.id)).toContain(issue.id);
        expect(archive.deletedProjects.map((p) => p.id)).toContain(project.id);
      });

      it("restores a deleted issue, which leaves the archive's deleted list", async () => {
        const issue = await anIssue("Undo me");
        await deleteIssue(world.owner.as, world.workspaceId, issue.id);
        expect((await restoreIssue(world.owner.as, world.workspaceId, issue.id)).id).toBe(issue.id);
        expect((await teamArchive()).deletedIssues.map((i) => i.id)).not.toContain(issue.id);
      });

      it("restores a deleted project with its teams", async () => {
        const project = await aDeletedProject();
        const restored = await restoreProject(world.owner.as, world.workspaceId, project.id);
        expect(restored.teamIds).toEqual([teamId]);
      });
    });

    describe("after 30 days", () => {
      /** An issue deleted 31 days ago. */
      const aLongDeletedIssue = async (title: string) => {
        const issue = await anIssue(title);
        await deleteIssue(world.owner.as, world.workspaceId, issue.id);
        await db
          .update(schema.issue)
          .set({ deletedAt: new Date(Date.now() - 31 * DAY) })
          .where(eq(schema.issue.id, issue.id));
        return issue;
      };

      it("refuses to restore an issue deleted too long ago", async () => {
        const issue = await aLongDeletedIssue("Ancient");
        expect(await refusal(restoreIssue(world.owner.as, world.workspaceId, issue.id))).toMatch(
          /^conflict/,
        );
      });

      it("purges an issue deleted too long ago for good, and only that one", async () => {
        // Given a fresh workspace with one long-deleted issue and one deleted yesterday
        world = await aWorld(db, "Purge");
        teamId = (await world.aTeam("Eng", "ENG")).id;
        const issue = await aLongDeletedIssue("Fossil");
        const recent = await anIssue("Recent");
        await deleteIssue(world.owner.as, world.workspaceId, recent.id);
        // When the prune runs
        const purged = await purgeDeletedItems(db, { workspaceId: world.workspaceId });
        // Then only the old one is gone
        expect(purged.issues).toBe(1);
        const left = await db.select().from(schema.issue).where(eq(schema.issue.id, issue.id));
        expect(left).toHaveLength(0);
      });
    });
  },
);
