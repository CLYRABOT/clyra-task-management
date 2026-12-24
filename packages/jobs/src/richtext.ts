import { applyDescriptionSnapshot, loadRichDoc } from "@clyra/commands";
import { yStateToMarkdown } from "@clyra/richtext";
import { onEvent } from "./definitions.ts";

/**
 * Keeps `issue.description` (markdown) in step with the co-edited Yjs document, so search, the API,
 * exports and clients without the editor see the current text (design §5.6). It always renders
 * the latest stored state, so a retry or an out-of-order job writes the same result.
 */
export const richTextSnapshotJob = onEvent({
  name: "richtext.snapshot",
  on: ["richdoc.saved"],
  // Saves arrive every few seconds while someone types; several workers would only race.
  concurrency: 1,
  async handle(job, { db }) {
    const event = job.data;
    // Saves always carry the editor's id; the snapshot's sync action is attributed to them.
    if (!event.actorId) return;
    const state = await loadRichDoc(db, event.payload.name);
    if (!state) return;
    await applyDescriptionSnapshot(
      { db, principalId: event.actorId },
      event.workspaceId,
      event.payload.issueId,
      yStateToMarkdown(state),
    );
  },
});
