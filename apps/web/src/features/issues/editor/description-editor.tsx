import { richDocName } from "@clyra/richtext";
import { ImagePlus, Paperclip, SmilePlus } from "lucide-react";
import { type ComponentProps, useRef } from "react";
import { ReactionPills } from "../components/reactions.tsx";
import { toggleReaction } from "../data/mutations.ts";
import { EmojiPicker } from "./emoji-picker.tsx";
import { RichEditor, type RichEditorHandle } from "./rich-editor.tsx";
import { useCollabDoc } from "./use-collab-doc.ts";

const SURFACE = "mt-3 min-h-24 text-[14px] leading-relaxed text-foreground/90";

/**
 * The issue description, co-edited live (design §5.6). The Yjs document is the source of truth and
 * is kept locally too, so it opens instantly and works offline. `fallback` is the markdown copy the
 * worker derives, shown for the moment before the document is ready, and if access is refused.
 */
export function DescriptionEditor({
  workspaceId,
  issueId,
  viewerId,
  fallback,
}: {
  workspaceId: string;
  issueId: string;
  viewerId: string;
  fallback: string | null;
}) {
  const doc = useCollabDoc(richDocName({ kind: "issue", id: issueId, field: "description" }));
  const editor = useRef<RichEditorHandle>(null);

  if (doc.status !== "ready") {
    return (
      <div
        className={`${SURFACE} whitespace-pre-wrap`}
        aria-busy={doc.status === "loading"}
        data-testid="description-fallback"
      >
        {fallback || <span className="text-muted-foreground/60">No description</span>}
      </div>
    );
  }
  return (
    <div>
      <RichEditor
        ref={editor}
        key={doc.doc.guid}
        collab={{ doc: doc.doc, provider: doc.provider }}
        canEdit={doc.canEdit}
        workspaceId={workspaceId}
        issueId={issueId}
        label="Description"
        placeholder="Add description… Type / for blocks, @ to mention"
        className={SURFACE}
      />
      <div className="mt-3 flex flex-wrap items-center gap-1">
        <ReactionPills workspaceId={workspaceId} issueId={issueId} viewerId={viewerId} />
        <EmojiPicker
          label="Add reaction"
          onPick={(e) => e.emoji && void toggleReaction(workspaceId, issueId, e.emoji)}
        >
          <ToolButton label="Add reaction">
            <SmilePlus />
          </ToolButton>
        </EmojiPicker>
        {doc.canEdit && (
          <>
            <ToolButton label="Insert image" onClick={() => editor.current?.pickFiles("image")}>
              <ImagePlus />
            </ToolButton>
            <ToolButton label="Attach files" onClick={() => editor.current?.pickFiles("file")}>
              <Paperclip />
            </ToolButton>
          </>
        )}
        {!doc.live && doc.canEdit && (
          <span className="ml-2 text-[12px] text-muted-foreground">
            Offline — changes are saved on this device and sync when you reconnect
          </span>
        )}
      </div>
    </div>
  );
}

function ToolButton({ label, children, ...props }: ComponentProps<"button"> & { label: string }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      className="flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground data-[state=open]:bg-accent [&_svg]:size-4"
      {...props}
    >
      {children}
    </button>
  );
}
