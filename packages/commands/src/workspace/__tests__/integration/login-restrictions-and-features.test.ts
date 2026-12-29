import { createDb, runMigrations } from "@clyra/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  getSecuritySettings,
  listAuditEntries,
  loadActor,
  updateSecuritySettings,
  updateWorkspaceFeatures,
} from "../../../index.ts";
import { aWorld, outcome, type Person, type World } from "../../../testing/index.ts";

const url = process.env.DATABASE_URL ?? "";

describe.skipIf(!url)("Workspace: security and feature settings", () => {
  const { db, pool } = createDb(url || "postgres://unused");
  let world: World;
  let admin: Person;
  let member: Person;
  let guest: Person;

  /** `who`, in a session they signed into with `loginMethod`. */
  const signedIn = (who: Person, loginMethod: string | null) => ({ ...who.as, loginMethod });
  const access = (who: Person, loginMethod: string | null) =>
    outcome(loadActor(db, world.workspaceId, signedIn(who, loginMethod)));

  beforeAll(async () => {
    await runMigrations(url);
    world = await aWorld(db, "Secure");
    await world.aTeam();
    admin = await world.aPerson("Admin", "admin");
    member = await world.aPerson("Member");
    guest = await world.aPerson("Guest", "guest");
  });
  afterAll(() => pool.end());

  describe("restricting login methods", () => {
    it("allows every login method by default, with admins exempt", async () => {
      const settings = await getSecuritySettings(
        signedIn(world.owner, "password"),
        world.workspaceId,
      );
      expect(settings).toEqual({ allowedLoginMethods: null, adminsBypassLoginRestriction: true });
    });

    it("lets a member in with a password by default", async () => {
      const actor = await loadActor(db, world.workspaceId, signedIn(member, "password"));
      expect(actor.role).toBe("member");
    });

    it("refuses members the settings", async () => {
      const read = getSecuritySettings(signedIn(member, "google"), world.workspaceId);
      expect(await outcome(read)).toBe("forbidden");
    });

    it("refuses an empty list of methods", async () => {
      const update = updateSecuritySettings(signedIn(world.owner, "password"), world.workspaceId, {
        allowedLoginMethods: [],
      });
      expect(await outcome(update)).toBe("validation");
    });

    describe("when only Google is allowed", () => {
      beforeAll(async () => {
        await updateSecuritySettings(signedIn(world.owner, "password"), world.workspaceId, {
          allowedLoginMethods: ["google"],
        });
      });

      it("refuses a member who signed in with a password", async () => {
        expect(await access(member, "password")).toBe("login_method_not_allowed");
      });

      it("refuses a member whose sign-in method is unknown", async () => {
        expect(await access(member, null)).toBe("login_method_not_allowed");
      });

      it("lets a member in who signed in with Google", async () => {
        expect(await access(member, "google")).toBe("ok");
      });

      it("never refuses owners", async () => {
        expect(await access(world.owner, "password")).toBe("ok");
      });

      it("never refuses guests", async () => {
        expect(await access(guest, "password")).toBe("ok");
      });

      it("lets admins in while they are exempt", async () => {
        expect(await access(admin, "password")).toBe("ok");
      });

      it("doesn't apply to jobs and internal checks, which have no session", async () => {
        expect(await outcome(loadActor(db, world.workspaceId, member.id))).toBe("ok");
      });

      it("refuses an admin removing their own exemption, so they can't lock themselves out", async () => {
        const update = updateSecuritySettings(signedIn(admin, "password"), world.workspaceId, {
          adminsBypassLoginRestriction: false,
        });
        expect(await outcome(update)).toBe("validation");
      });

      describe("and the owner removes the admins' exemption", () => {
        beforeAll(async () => {
          await updateSecuritySettings(signedIn(world.owner, "password"), world.workspaceId, {
            adminsBypassLoginRestriction: false,
          });
        });

        it("refuses admins who signed in another way", async () => {
          expect(await access(admin, "password")).toBe("login_method_not_allowed");
        });

        it("records each change in the audit log with what it was and what it became", async () => {
          const { entries } = await listAuditEntries(
            signedIn(world.owner, "password"),
            world.workspaceId,
            { types: ["security.settings_changed"] },
          );
          expect(entries.map((e) => e.metadata)).toEqual([
            {
              from: { adminsBypassLoginRestriction: true },
              to: { adminsBypassLoginRestriction: false },
            },
            { from: { allowedLoginMethods: null }, to: { allowedLoginMethods: ["google"] } },
          ]);
        });
      });
    });
  });

  describe("feature switches", () => {
    // Feature changes are a separate workspace so the login rules above don't apply.
    let ws: World;
    let wsAdmin: Person;
    let wsMember: Person;
    beforeAll(async () => {
      ws = await aWorld(db, "Features");
      wsAdmin = await ws.aPerson("Admin", "admin");
      wsMember = await ws.aPerson("Member");
    });
    const features = (by: Person, input: Parameters<typeof updateWorkspaceFeatures>[2]) =>
      updateWorkspaceFeatures(by.as, ws.workspaceId, input);

    it("refuses members turning a feature off", async () => {
      expect(await outcome(features(wsMember, { initiatives: false }))).toBe("forbidden");
    });

    it("lets admins turn initiatives off, leaving other settings alone", async () => {
      expect(await features(wsAdmin, { initiatives: false })).toMatchObject({
        initiatives: false,
        teamCreation: "members",
      });
    });

    it("lets admins turn initiatives back on", async () => {
      expect(await features(ws.owner, { initiatives: true })).toMatchObject({
        initiatives: true,
        teamCreation: "members",
      });
    });

    it("records feature changes in the audit log", async () => {
      await features(wsAdmin, { initiatives: false });
      const { entries } = await listAuditEntries(ws.owner.as, ws.workspaceId, {});
      expect(entries.some((e) => e.type === "workspace.features_changed")).toBe(true);
    });

    it("lets admins pick the git branch format", async () => {
      expect(await features(wsAdmin, { gitBranchFormat: "identifier-title" })).toMatchObject({
        gitBranchFormat: "identifier-title",
      });
    });

    it("refuses a branch format that doesn't exist", async () => {
      expect(await outcome(features(wsAdmin, { gitBranchFormat: "nope" }))).toBe("validation");
    });

    it("refuses members picking the branch format", async () => {
      expect(await outcome(features(wsMember, { gitBranchFormat: "identifier" }))).toBe(
        "forbidden",
      );
    });
  });
});
