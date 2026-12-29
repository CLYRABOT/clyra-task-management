import { createDb, runMigrations, schema } from "@clyra/db";
import { newId } from "@clyra/domain";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  acceptInvitation,
  CommandError,
  createTeam,
  createWorkspace,
  getSecuritySettings,
  inviteMembers,
  listAuditEntries,
  loadActor,
  updateSecuritySettings,
  updateWorkspaceFeatures,
} from "../../../index.ts";

const url = process.env.DATABASE_URL ?? "";

describe.skipIf(!url)("workspace security: restrict login methods", () => {
  const { db, pool } = createDb(url || "postgres://unused");
  const tag = `${Date.now()}${Math.floor(Math.random() * 1e4)}`;
  const as = (principalId: string, loginMethod?: string | null) => ({
    db,
    principalId,
    loginMethod,
  });
  let owner = "";
  let ws = "";
  const people: Record<"admin" | "member" | "guest", string> = { admin: "", member: "", guest: "" };

  async function makeUser(name: string) {
    const id = newId();
    const email = `${name}.${tag}@example.com`;
    await db.insert(schema.user).values({ id, name, username: id, email, emailVerified: true });
    await db.insert(schema.principal).values({ id, kind: "user" });
    return { id, email };
  }

  const code = (p: Promise<unknown>) =>
    p.then(
      () => "ok",
      (e: unknown) => (e instanceof CommandError ? e.code : String(e)),
    );

  beforeAll(async () => {
    await runMigrations(url);
    owner = (await makeUser("owner")).id;
    ws =
      (await createWorkspace(as(owner), { name: "Secure", urlKey: `sec-${tag}`, logoUrl: null }))
        ?.id ?? "";
    await createTeam(as(owner), ws, { name: "Eng", key: "ENG" });
    for (const role of ["admin", "member", "guest"] as const) {
      const u = await makeUser(role);
      const res = await inviteMembers(as(owner), ws, {
        invites: [{ email: u.email, role }],
      });
      await acceptInvitation(as(u.id), { token: res.tokens[0]?.token ?? "" });
      people[role] = u.id;
    }
  });

  afterAll(async () => {
    await pool.end();
  });

  it("allows everything by default", async () => {
    expect(await getSecuritySettings(as(owner, "password"), ws)).toEqual({
      allowedLoginMethods: null,
      adminsBypassLoginRestriction: true,
    });
    expect((await loadActor(db, ws, as(people.member, "password"))).role).toBe("member");
  });

  it("refuses members who signed in another way, but never owners or guests", async () => {
    await updateSecuritySettings(as(owner, "password"), ws, { allowedLoginMethods: ["google"] });
    expect(await code(loadActor(db, ws, as(people.member, "password")))).toBe(
      "login_method_not_allowed",
    );
    expect(await code(loadActor(db, ws, as(people.member, null)))).toBe("login_method_not_allowed");
    expect(await code(loadActor(db, ws, as(people.member, "google")))).toBe("ok");
    expect(await code(loadActor(db, ws, as(owner, "password")))).toBe("ok");
    expect(await code(loadActor(db, ws, as(people.guest, "password")))).toBe("ok");
    expect(await code(loadActor(db, ws, as(people.admin, "password")))).toBe("ok");
    // Jobs and internal checks (no session) are unaffected.
    expect(await code(loadActor(db, ws, people.member))).toBe("ok");
  });

  it("applies to admins when the bypass is off, and stops an admin locking themselves out", async () => {
    expect(
      await code(
        updateSecuritySettings(as(people.admin, "password"), ws, {
          adminsBypassLoginRestriction: false,
        }),
      ),
    ).toBe("validation");
    await updateSecuritySettings(as(owner, "password"), ws, {
      adminsBypassLoginRestriction: false,
    });
    expect(await code(loadActor(db, ws, as(people.admin, "password")))).toBe(
      "login_method_not_allowed",
    );
  });

  it("is for owners and admins only, validated, and audited with a diff", async () => {
    expect(await code(getSecuritySettings(as(people.member, "google"), ws))).toBe("forbidden");
    expect(
      await code(updateSecuritySettings(as(owner, "password"), ws, { allowedLoginMethods: [] })),
    ).toBe("validation");
    const { entries } = await listAuditEntries(as(owner, "password"), ws, {
      types: ["security.settings_changed"],
    });
    expect(entries[0]?.metadata).toEqual({
      from: { adminsBypassLoginRestriction: true },
      to: { adminsBypassLoginRestriction: false },
    });
    expect(entries[1]?.metadata).toEqual({
      from: { allowedLoginMethods: null },
      to: { allowedLoginMethods: ["google"] },
    });
  });

  it("feature switches: admins turn initiatives off and on, members can't, and it's audited", async () => {
    expect(await code(updateWorkspaceFeatures(as(people.member), ws, { initiatives: false }))).toBe(
      "forbidden",
    );
    expect(
      await updateWorkspaceFeatures(as(people.admin), ws, { initiatives: false }),
    ).toMatchObject({
      initiatives: false,
      teamCreation: "members",
    });
    const entries = await listAuditEntries(as(owner), ws, {});
    expect(entries.entries.some((e) => e.type === "workspace.features_changed")).toBe(true);
    expect(await updateWorkspaceFeatures(as(owner), ws, { initiatives: true })).toMatchObject({
      initiatives: true,
      teamCreation: "members",
    });
  });

  it("lets admins pick the git branch format", async () => {
    expect(
      await updateWorkspaceFeatures(as(people.admin), ws, { gitBranchFormat: "identifier-title" }),
    ).toMatchObject({ gitBranchFormat: "identifier-title" });
    expect(
      await code(updateWorkspaceFeatures(as(people.admin), ws, { gitBranchFormat: "nope" })),
    ).toBe("validation");
    expect(
      await code(updateWorkspaceFeatures(as(people.member), ws, { gitBranchFormat: "identifier" })),
    ).toBe("forbidden");
  });
});
