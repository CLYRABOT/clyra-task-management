import {
  createIssue,
  createTeam,
  createWorkspace,
  saveRichDoc,
  seedRichDoc,
} from "@clyra/commands";
import { createDb, runMigrations, schema } from "@clyra/db";
import { newId } from "@clyra/domain";
import { markdownToYUpdate, richDocName } from "@clyra/richtext";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { richTextSnapshotJob } from "../../../richtext/index.ts";
import type { JobContext } from "../../../shared/definitions.ts";

const url = process.env.DATABASE_URL ?? "";
const silent = { info: () => {}, warn: () => {}, error: () => {} };
type SnapshotJob = Parameters<typeof richTextSnapshotJob.handle>[0];

describe.skipIf(!url)("Rich text snapshot: the description's markdown copy", () => {
  const { db, pool } = createDb(url || "postgres://unused");
  const tag = `${Date.now()}${Math.floor(Math.random() * 1e4)}`;
  const jobCtx: JobContext = { db, pool, log: silent, settings: { auditRetentionDays: 90 } };
  let owner = "";
  let ws = "";
  let team = "";

  /** An issue whose collaborative description was saved as `markdown`, and its snapshot job. */
  async function anIssueWithSavedDescription(markdown: string) {
    const ctx = { db, principalId: owner };
    const issue = await createIssue(ctx, ws, {
      id: newId(),
      teamId: team,
      title: "Snap",
      description: "seed",
      stateId: null,
      assigneeId: null,
      priority: 0,
      estimate: null,
      labelIds: [],
      parentId: null,
      dueDate: null,
    });
    const name = richDocName({ kind: "issue", id: issue.id, field: "description" });
    await saveRichDoc(ctx, { name, workspaceId: ws, state: markdownToYUpdate(markdown) });
    const job = {
      id: "manual",
      data: {
        topic: "richdoc.saved",
        workspaceId: ws,
        actorId: owner,
        payload: { name, issueId: issue.id },
      },
    } as unknown as SnapshotJob;
    return { issueId: issue.id, job };
  }

  beforeAll(async () => {
    await runMigrations(url);
    owner = newId();
    await db
      .insert(schema.user)
      .values({ id: owner, name: "o", username: owner, email: `snap.${tag}@example.com` });
    await db.insert(schema.principal).values({ id: owner, kind: "user" });
    const ctx = { db, principalId: owner };
    ws =
      (await createWorkspace(ctx, { name: "Snap", urlKey: `snap-${tag}`, logoUrl: null }))?.id ??
      "";
    team = (await createTeam(ctx, ws, { name: "Snap", key: "SNP" })).id;
  });
  afterAll(() => pool.end());

  it("writes the stored document into the issue's description as markdown", async () => {
    const markdown = "# Plan\n\n- ship **it**\n- then [docs](https://example.com)";
    const { issueId, job } = await anIssueWithSavedDescription(markdown);
    await richTextSnapshotJob.handle(job, jobCtx);
    const row = await pool.query("select description from issue where id = $1", [issueId]);
    expect(row.rows[0]?.description).toBe(markdown);
  });

  it("syncs one update for the description even when the job runs twice", async () => {
    const markdown = "Retried **twice**";
    const { issueId, job } = await anIssueWithSavedDescription(markdown);
    await richTextSnapshotJob.handle(job, jobCtx);
    await richTextSnapshotJob.handle(job, jobCtx);
    const row = await pool.query("select description from issue where id = $1", [issueId]);
    expect(row.rows[0]?.description).toBe(markdown);
    const updates = (
      await pool.query("select 1 from sync_action where model_id = $1 and action = 'U'", [issueId])
    ).rows;
    expect(updates).toHaveLength(1);
  });

  it("gives up on a state that can't be decoded, with a warning, instead of retrying", async () => {
    const name = richDocName({ kind: "issue", id: newId(), field: "description" });
    const brokenWs = newId();
    // Seeded, not saved: no event, so a dev worker on this database never sees it.
    await seedRichDoc(db, { name, workspaceId: brokenWs, state: Uint8Array.of(8) });
    const warnings: unknown[] = [];
    const job = {
      id: "broken",
      data: { topic: "richdoc.saved", workspaceId: brokenWs, actorId: newId(), payload: { name } },
    } as unknown as SnapshotJob;
    // When it runs, it resolves (so pg-boss doesn't retry) and logs one warning
    await richTextSnapshotJob.handle(job, {
      ...jobCtx,
      log: { ...silent, warn: (o: unknown) => warnings.push(o) },
    });
    expect(warnings).toHaveLength(1);
  });
});
