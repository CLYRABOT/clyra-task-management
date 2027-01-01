import { addTeamMember, createTeam } from "@clyra/commands";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  allowOnly,
  aWorkspace,
  configured,
  cookieFor,
  done,
  get,
  idsOf,
  json,
  ndjson,
  SYNC_SCHEMA_VERSION,
  signIn,
  type Workspace,
} from "../harness.ts";

const SIGN_IN_REQUIRED = { error: { code: "unauthorized", message: "Sign in required" } };

describe.skipIf(!configured)("Sync bootstrap over HTTP", () => {
  let acme: Workspace;
  let owner = "";
  let member = "";
  let guest = "";
  let outsider = "";
  let eng = "";
  let design = "";
  let secret = "";
  let engIssue = "";
  let designIssue = "";
  let secretIssue = "";
  const path = (teams?: string[]) =>
    `/sync/bootstrap?workspaceId=${acme.workspaceId}${teams ? `&teams=${teams.join(",")}` : ""}`;

  beforeAll(async () => {
    acme = await aWorkspace("Acme");
    const m = await acme.aPerson("Mia Member", "member");
    const g = await acme.aPerson("Gus Guest", "guest");
    const o = await acme.anOutsider("Olga Outsider");
    const engTeam = await acme.aTeam("Engineering", "ENG");
    const designTeam = await acme.aTeam("Design", "DES");
    const secretTeam = await createTeam(acme.owner.as, acme.workspaceId, {
      name: "Secret",
      key: "SEC",
      private: true,
    });
    if (!engTeam || !designTeam || !secretTeam) throw new Error("teams were not created");
    [eng, design, secret] = [engTeam.id, designTeam.id, secretTeam.id];
    await addTeamMember(acme.owner.as, acme.workspaceId, eng, { principalId: g.id });
    engIssue = (await acme.anIssue(eng, { title: "Login loops" })).id;
    designIssue = (await acme.anIssue(design, { title: "New icons" })).id;
    secretIssue = (await acme.anIssue(secret, { title: "Acquisition" })).id;
    owner = (await signIn(acme.owner.id)).cookie;
    member = (await signIn(m.id)).cookie;
    guest = (await signIn(g.id)).cookie;
    outsider = (await signIn(o.id)).cookie;
  });

  afterAll(done);

  describe("who gets an answer", () => {
    it("asks for sign-in without a session", async () => {
      const answer = await get(path());
      expect(answer.status).toBe(401);
      expect(json(answer)).toEqual(SIGN_IN_REQUIRED);
    });

    it("asks for sign-in when the cookie's signature doesn't match its token", async () => {
      const { token } = await signIn(acme.owner.id);
      const forged = cookieFor(token, "a-different-secret-of-at-least-32-chars");
      const answer = await get(path(), forged);
      expect(answer.status).toBe(401);
      expect(json(answer)).toEqual(SIGN_IN_REQUIRED);
    });

    it("asks for sign-in when the session has expired", async () => {
      const { cookie } = await signIn(acme.owner.id, { expiresInMs: -60_000 });
      const answer = await get(path(), cookie);
      expect(answer.status).toBe(401);
      expect(json(answer)).toEqual(SIGN_IN_REQUIRED);
    });

    it("refuses a workspace id that isn't an id, naming the field", async () => {
      const answer = await get("/sync/bootstrap?workspaceId=acme", owner);
      expect(answer.status).toBe(400);
      expect(json(answer)).toEqual({
        error: { code: "validation", message: "Invalid workspaceId", field: "workspaceId" },
      });
    });

    it("hides a workspace from someone outside it, as if it didn't exist", async () => {
      const answer = await get(path(), outsider);
      expect(answer.status).toBe(404);
      expect(json(answer)).toEqual({
        error: { code: "not_found", message: "Workspace not found" },
      });
    });

    it("refuses a member's session signed in a way the workspace doesn't allow", async () => {
      const strict = await aWorkspace("Strict");
      await allowOnly(strict.workspaceId, ["google"]);
      const m = await strict.aPerson("Mia Member", "member");
      const { cookie } = await signIn(m.id, { loginMethod: "email" });
      const answer = await get(`/sync/bootstrap?workspaceId=${strict.workspaceId}`, cookie);
      expect(answer.status).toBe(403);
      expect(json(answer)).toEqual({
        error: {
          code: "login_method_not_allowed",
          message:
            "This workspace doesn't allow the way you signed in. Sign in with an allowed method.",
        },
      });
    });

    it("lets the owner in however they signed in, so nobody locks the workspace", async () => {
      const strict = await aWorkspace("Strict");
      await allowOnly(strict.workspaceId, ["google"]);
      const { cookie } = await signIn(strict.owner.id, { loginMethod: "email" });
      const answer = await get(`/sync/bootstrap?workspaceId=${strict.workspaceId}`, cookie);
      expect(answer.status).toBe(200);
    });
  });

  describe("what is sent", () => {
    it("streams NDJSON that is never cached and ends with the cursor and the groups", async () => {
      const answer = await get(path(), member);
      expect(answer.status).toBe(200);
      expect(answer.headers.get("content-type")).toBe("application/x-ndjson; charset=utf-8");
      expect(answer.headers.get("cache-control")).toBe("no-store");
      expect(answer.text.endsWith("\n")).toBe(true);
      const { rows, meta } = ndjson(answer);
      expect(rows.every((r) => typeof r.m === "string" && typeof r.d === "object")).toBe(true);
      expect(meta).toEqual({
        lastSyncId: await acme.syncHead(),
        groups: expect.arrayContaining([`ws:${acme.workspaceId}`, `team:${eng}`, `team:${design}`]),
        schemaVersion: SYNC_SCHEMA_VERSION,
        principalId: expect.any(String),
      });
    });

    it("gives a private team and its issues only to the people on it", async () => {
      const mine = ndjson(await get(path(), owner));
      expect(idsOf(mine.rows, "team")).toContain(secret);
      expect(idsOf(mine.rows, "issue")).toContain(secretIssue);
      const theirs = ndjson(await get(path(), member));
      expect(idsOf(theirs.rows, "team")).not.toContain(secret);
      expect(idsOf(theirs.rows, "issue")).not.toContain(secretIssue);
      expect(theirs.meta.groups).not.toContain(`team:${secret}`);
    });

    it("gives a guest only the teams they were added to", async () => {
      const { rows, meta } = ndjson(await get(path(), guest));
      expect(idsOf(rows, "issue")).toContain(engIssue);
      expect(idsOf(rows, "issue")).not.toContain(designIssue);
      expect(meta.groups).toContain(`team:${eng}`);
      expect(meta.groups).not.toContain(`team:${design}`);
    });

    it("sends only the asked-for teams' issues in a partial bootstrap, and says which", async () => {
      const { rows, meta } = ndjson(await get(path([eng]), member));
      expect(idsOf(rows, "issue")).toContain(engIssue);
      expect(idsOf(rows, "issue")).not.toContain(designIssue);
      expect(meta.teams).toEqual([eng]);
    });

    it("ignores a hidden team asked for by name in a partial bootstrap", async () => {
      const { rows } = ndjson(await get(path([secret, eng]), member));
      expect(idsOf(rows, "issue")).not.toContain(secretIssue);
      expect(idsOf(rows, "issue")).toContain(engIssue);
    });
  });
});
