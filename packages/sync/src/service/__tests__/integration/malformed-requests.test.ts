import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { aSyncServer, type SyncServer, type Workspace } from "./sync-server.ts";

const url = process.env.DATABASE_URL ?? "";

/** A request with a malformed id is the client's mistake, not the server's. */
describe.skipIf(!url)("Sync: malformed requests", () => {
  let sync: SyncServer;
  let acme: Workspace;

  beforeAll(async () => {
    sync = await aSyncServer(url);
    acme = await sync.aWorkspace("Acme");
  });

  afterAll(() => sync.stop());

  it("answers a batch for an issue id that isn't an id with 400, not a server error", async () => {
    const owner = acme.as(acme.owner);
    const { status } = await owner.batch("model=issue_history&issueId=not-an-id");
    expect(status).toBe(400);
  });

  it("answers a batch for a workspace id that isn't an id with 400", async () => {
    const stranger = sync.client(acme.owner, "acme");
    const { status } = await stranger.batch("model=closed_issues&teamId=not-an-id");
    expect(status).toBe(400);
  });
});
