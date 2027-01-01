import { createTeam } from "@clyra/commands";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  allowOnly,
  anApiKey,
  aWorkspace,
  configured,
  done,
  send,
  signIn,
  type Workspace,
} from "../harness.ts";

// biome-ignore lint/suspicious/noExplicitAny: answers are read as loose JSON, field by field
type Body = Record<string, any>;
const body = (a: { text: string }) => JSON.parse(a.text) as Body;

/** Every key of a team row, as the Node server's `select()` sends it. */
const TEAM_ROW_KEYS = [
  "autoCloseChildren",
  "autoCloseParent",
  "color",
  "createdAt",
  "cycleAutoAddCompleted",
  "cycleAutoAddStarted",
  "cycleCooldownWeeks",
  "cycleDurationWeeks",
  "cycleRemoveToBacklog",
  "cycleSeq",
  "cycleStartDay",
  "cycleUpcomingCount",
  "cyclesEnabled",
  "deletedAt",
  "deletedBy",
  "description",
  "docLinkSharers",
  "docLinkSharing",
  "icon",
  "id",
  "inheritEstimates",
  "inheritStates",
  "issueSeq",
  "joinPolicy",
  "key",
  "memberManage",
  "name",
  "parentId",
  "previousKeys",
  "private",
  "retiredAt",
  "settingsManage",
  "subAccess",
  "timeZone",
  "updatedAt",
  "workspaceId",
];

describe.skipIf(!configured)("The REST API", () => {
  let acme: Workspace;
  let owner = "";
  let member = "";
  let memberId = "";
  let eng = "";
  let secret = "";
  const ws = (rest: string) => `/api/v1/workspaces/${acme.workspaceId}${rest}`;

  beforeAll(async () => {
    acme = await aWorkspace("Acme");
    const m = await acme.aPerson("Mia Member", "member");
    memberId = m.id;
    const engTeam = await acme.aTeam("Engineering", "ENG");
    const secretTeam = await createTeam(acme.owner.as, acme.workspaceId, {
      name: "Secret",
      key: "SEC",
      private: true,
    });
    if (!engTeam || !secretTeam) throw new Error("teams were not created");
    [eng, secret] = [engTeam.id, secretTeam.id];
    owner = (await signIn(acme.owner.id)).cookie;
    member = (await signIn(m.id)).cookie;
  });

  afterAll(done);

  it("refuses a request without a session or a key", async () => {
    const answer = await send("GET", ws("/members"));
    expect(answer.status).toBe(401);
    expect(body(answer)).toEqual({
      error: { code: "unauthorized", message: "Sign in required" },
    });
  });

  it("refuses a key nobody has", async () => {
    const answer = await send("GET", ws("/members"), { key: "clyra_nothing-like-it" });
    expect(answer.status).toBe(401);
    expect(body(answer).error.message).toBe("Invalid, expired or revoked API key");
  });

  it("holds a read key to reading", async () => {
    const key = await anApiKey(acme.owner, acme.workspaceId, "read");
    const write = await send("POST", ws("/teams"), { key, body: { name: "Ops", key: "OPS" } });
    const read = await send("GET", ws("/teams"), { key });
    expect(write.status).toBe(403);
    expect(body(write)).toEqual({
      error: { code: "forbidden", message: "This API key can't make this request" },
    });
    expect(read.status).toBe(200);
  });

  it("answers a new team with its whole row", async () => {
    const answer = await send("POST", ws("/teams"), {
      cookie: owner,
      body: { name: "Platform", key: "PLA" },
    });
    expect(answer.status).toBe(201);
    const team = body(answer).team;
    expect(Object.keys(team).sort()).toEqual(TEAM_ROW_KEYS);
    expect(team).toMatchObject({ name: "Platform", key: "PLA", issueSeq: 0, deletedAt: null });
    expect(team.createdAt).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/);
  });

  it("lists only the teams someone may see", async () => {
    const answer = await send("GET", ws("/teams"), { cookie: member });
    const ids = (body(answer).teams as Body[]).map((t) => t.id);
    expect(ids).toContain(eng);
    expect(ids).not.toContain(secret);
    expect(Object.keys((body(answer).teams as Body[])[0] ?? {}).sort()).toEqual(TEAM_ROW_KEYS);
  });

  it("refuses a team without a name, on the name", async () => {
    const answer = await send("POST", ws("/teams"), {
      cookie: owner,
      body: { name: "", key: "X" },
    });
    expect(answer.status).toBe(400);
    expect(body(answer).error).toMatchObject({ code: "validation", field: "name" });
  });

  it("tells who someone is and where onboarding stands", async () => {
    const answer = await send("GET", "/api/v1/me", { cookie: member });
    expect(answer.status).toBe(200);
    const me = body(answer);
    expect(me.user).toMatchObject({ id: memberId, name: "Mia Member" });
    expect(Object.keys(me.user).sort()).toEqual([
      "email",
      "emailVerified",
      "id",
      "image",
      "name",
      "preferences",
      "productUpdates",
      "timeZone",
      "username",
    ]);
    const here = (me.workspaces as Body[]).find((w) => w.id === acme.workspaceId);
    expect(here).toMatchObject({ name: "Acme", role: "member", loginBlocked: null });
    expect(here?.teamCount).toBeGreaterThanOrEqual(2);
    expect(me.pendingInvitations).toEqual([]);
    expect(me.onboarding.step).toBe("profile");
  });

  it("marks a workspace whose sign-in rules refuse the session", async () => {
    const other = await aWorkspace("Strict");
    await allowOnly(other.workspaceId, ["google"]);
    const person = await other.aPerson("Sam Strict", "member");
    const cookie = (await signIn(person.id, { loginMethod: "email" })).cookie;
    const me = body(await send("GET", "/api/v1/me", { cookie }));
    const strict = (me.workspaces as Body[]).find((w) => w.id === other.workspaceId);
    expect(strict?.loginBlocked).toEqual({ allowedMethods: ["google"] });
  });

  it("answers the security settings to an owner", async () => {
    const answer = await send("GET", ws("/security"), { cookie: owner });
    expect(answer.status).toBe(200);
    expect(body(answer)).toEqual({
      security: { allowedLoginMethods: null, adminsBypassLoginRestriction: true },
    });
  });

  it("refuses a member status that is neither active nor suspended", async () => {
    const answer = await send("PATCH", ws(`/members/${memberId}`), {
      cookie: owner,
      body: { status: "away" },
    });
    expect(answer.status).toBe(400);
    expect(body(answer)).toEqual({
      error: {
        code: "validation",
        message: "Status must be active or suspended",
        field: "status",
      },
    });
  });

  it("answers a join with no content", async () => {
    const answer = await send("POST", ws(`/teams/${eng}/join`), { cookie: member });
    expect([answer.status, answer.text]).toEqual([204, ""]);
  });

  it("answers a visibility change with the synced team", async () => {
    const team = await acme.aTeam("Design", "DES");
    const answer = await send("PUT", ws(`/teams/${team?.id}/visibility`), {
      cookie: owner,
      body: { private: true },
    });
    expect(answer.status).toBe(200);
    expect(body(answer).team).toMatchObject({ id: team?.id, private: true });
    expect(body(answer).team).not.toHaveProperty("issueSeq");
  });

  it("needs a token or an invitation to accept", async () => {
    const answer = await send("POST", "/api/v1/invitations/accept", {
      cookie: member,
      body: {},
    });
    expect(answer.status).toBe(400);
    expect(body(answer)).toEqual({
      error: { code: "validation", message: "Provide token or invitationId" },
    });
  });

  it("says when a workspace URL is free or taken", async () => {
    const check = async (key: string) =>
      body(await send("GET", `/api/v1/workspaces/check-url?key=${key}`, { cookie: owner }));
    expect(await check(`f-${acme.tag}`)).toEqual({ available: true, key: `f-${acme.tag}` });
    expect((await check(`t-${acme.tag}`)).available).toBe(false);
  });

  it("shows an invitation link that doesn't exist as not found, signed out", async () => {
    const answer = await send("GET", "/api/invitations/abcdefghijklmnopqrstuvwxyz");
    expect(answer.status).toBe(404);
    expect(body(answer)).toEqual({
      error: { code: "not_found", message: "This invitation link isn't valid" },
    });
  });
});
