import { runTeamIssueMove } from "@clyra/commands";
import { onEvent } from "../shared/definitions.ts";

/**
 * Moves a team's issues to another team (T12). The run only picks up issues still in the source
 * team and records progress as it goes, so a retry after a crash carries on where it stopped.
 */
export const teamIssueMoveJob = onEvent({
  name: "team.move_issues",
  on: ["team.issues_move_requested"],
  // A big team takes a while; each issue is its own short transaction.
  queue: { retryLimit: 3, retryDelay: 10, retryBackoff: true, expireInSeconds: 3600 },
  concurrency: 1,
  async handle(job, { db }) {
    await runTeamIssueMove(db, job.data.payload.moveId);
  },
});
