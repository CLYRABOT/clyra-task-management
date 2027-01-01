import { createTeam } from "@clyra/commands";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  aWorkspace,
  closedDaysAgo,
  configured,
  done,
  get,
  idsOf,
  json,
  signIn,
  type Workspace,
} from "../harness.ts";

type Lines = { lines: { m: string; d: Record<string, unknown> }[] };

describe.skipIf(!configured)("Sync batches over HTTP", () => {
  let acme: Workspace;
  let owner = "";
  let member = "";
  let outsider = "";
  let eng = "";
  let secret = "";
  let openIssue = "";
  let closedLongAgo = "";
  let closedLately = "";
  let secretIssue = "";
  const batch = (query: string, cookie: string) =>
    get(`/sync/batch?workspaceId=${acme.workspaceId}&${query}`, cookie);

  beforeAll(async () => {
    acme = await aWorkspace("Acme");
    const m = await acme.aPerson("Mia Member", "member");
    const o = await acme.anOutsider("Olga Outsider");
    const engTeam = await acme.aTeam("Engineering", "ENG");
    const secretTeam = await createTeam(acme.owner.as, acme.workspaceId, {
      name: "Secret",
      key: "SEC",
      private: true,
    });
    if (!engTeam || !secretTeam) throw new Error("teams were not created");
    [eng, secret] = [engTeam.id, secretTeam.id];
    openIssue = (await acme.anIssue(eng, { title: "Open" })).id;
    closedLongAgo = (await acme.anIssue(eng, { title: "Closed long ago" })).id;
    closedLately = (await acme.anIssue(eng, { title: "Closed lately" })).id;
    secretIssue = (await acme.anIssue(secret, { title: "Acquisition" })).id;
    await closedDaysAgo(closedLongAgo, 400);
    await closedDaysAgo(closedLately, 1);
    owner = (await signIn(acme.owner.id)).cookie;
    member = (await signIn(m.id)).cookie;
    outsider = (await signIn(o.id)).cookie;
  });

  afterAll(done);

  it("sends an issue's history as JSON lines that are never cached", async () => {
    const answer = await batch(`model=issue_history&issueId=${openIssue}`, member);
    expect(answer.status).toBe(200);
    expect(answer.headers.get("content-type")).toBe("application/json");
    expect(answer.headers.get("cache-control")).toBe("no-store");
    const { lines } = json(answer) as Lines;
    expect(lines.length).toBeGreaterThan(0);
    for (const line of lines) {
      expect(line.m).toBe("issue_history");
      expect(line.d).toMatchObject({ issueId: openIssue, workspaceId: acme.workspaceId });
    }
  });

  it("sends nothing of a private team's issue to someone not on it", async () => {
    const answer = await batch(`model=issue_history&issueId=${secretIssue}`, member);
    expect(answer.status).toBe(200);
    expect(json(answer)).toEqual({ lines: [] });
  });

  it("sends a team's issues closed before the bootstrap window, and only those", async () => {
    const { lines } = json(await batch(`model=closed_issues&teamId=${eng}`, member)) as Lines;
    const ids = idsOf(lines, "issue");
    expect(ids).toContain(closedLongAgo);
    expect(ids).not.toContain(closedLately);
    expect(ids).not.toContain(openIssue);
  });

  it("sends no closed issues of a private team to someone not on it", async () => {
    const answer = await batch(`model=closed_issues&teamId=${secret}`, member);
    expect(json(answer)).toEqual({ lines: [] });
  });

  it("answers a model it doesn't know with no lines", async () => {
    const answer = await batch("model=everything", owner);
    expect(answer.status).toBe(200);
    expect(json(answer)).toEqual({ lines: [] });
  });

  it("refuses an issue id that isn't an id, naming the field", async () => {
    const answer = await batch("model=issue_history&issueId=42", owner);
    expect(answer.status).toBe(400);
    expect(json(answer)).toEqual({
      error: { code: "validation", message: "Invalid issueId", field: "issueId" },
    });
  });

  it("hides the workspace from someone outside it", async () => {
    const answer = await batch(`model=issue_history&issueId=${openIssue}`, outsider);
    expect(answer.status).toBe(404);
    expect(json(answer)).toEqual({ error: { code: "not_found", message: "Workspace not found" } });
  });
});
