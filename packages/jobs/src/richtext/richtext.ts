import {
  applyDescriptionSnapshot,
  applyDocumentSnapshot,
  applyInitiativeDescriptionSnapshot,
  applyProjectDescriptionSnapshot,
  loadRichDoc,
} from "@clyra/commands";
import { parseRichDocName, yStateToMarkdown } from "@clyra/richtext";
import { onEvent } from "../shared/definitions.ts";

/**
 * Keeps `issue.description` and `project.description` (markdown) in step with the co-edited Yjs document, so search, the API,
 * exports and clients without the editor see the current text (design §5.6). It always renders
 * the latest stored state, so a retry or an out-of-order job writes the same result.
 */
export const richTextSnapshotJob = onEvent({
  name: "richtext.snapshot",
  on: ["richdoc.saved"],
  // Saves arrive every few seconds while someone types; several workers would only race.
  concurrency: 1,
  async handle(job, { db, log }) {
    const event = job.data;
    // Saves always carry the editor's id; the snapshot's sync action is attributed to them.
    if (!event.actorId) return;
    const state = await loadRichDoc(db, event.payload.name);
    if (!state) return;
    const ref = parseRichDocName(event.payload.name);
    if (!ref) return;
    const ctx = { db, principalId: event.actorId };
    let markdown: string;
    try {
      markdown = yStateToMarkdown(state);
    } catch (err) {
      // A state that doesn't decode won't decode on a retry either: report it once and move on.
      log.warn({ err, name: event.payload.name }, "rich document state can't be decoded");
      return;
    }
    if (ref.kind === "document")
      await applyDocumentSnapshot(ctx, event.workspaceId, ref.id, markdown);
    else if (ref.kind === "project")
      await applyProjectDescriptionSnapshot(ctx, event.workspaceId, ref.id, markdown);
    else if (ref.kind === "initiative")
      await applyInitiativeDescriptionSnapshot(ctx, event.workspaceId, ref.id, markdown);
    else await applyDescriptionSnapshot(ctx, event.workspaceId, ref.id, markdown);
  },
});
