import { MAX_ATTACHMENT_BYTES } from "@clyra/domain";
import type { Editor } from "@tiptap/core";

export type UploadedFile = {
  id: string;
  name: string;
  size: number;
  contentType: string;
  isImage: boolean;
  url: string;
};

export async function uploadAttachment(issueId: string, file: File): Promise<UploadedFile> {
  if (file.size > MAX_ATTACHMENT_BYTES) throw new Error(`${file.name} is larger than 25 MB`);
  const body = new FormData();
  body.append("issueId", issueId);
  body.append("file", file);
  const res = await fetch("/api/v1/attachments", { method: "POST", body, credentials: "include" });
  const data = (await res.json().catch(() => ({}))) as {
    attachment?: UploadedFile;
    error?: { message: string };
  };
  if (!res.ok || !data.attachment) throw new Error(data.error?.message ?? "Upload failed");
  return data.attachment;
}

/** Content for an uploaded file: verified images inline, everything else as a file card. */
export function uploadedContent(file: UploadedFile) {
  return file.isImage
    ? { type: "image", attrs: { src: file.url, alt: file.name } }
    : {
        type: "fileAttachment",
        attrs: { href: file.url, name: file.name, size: file.size, mime: file.contentType },
      };
}

/**
 * Upload files and insert them at `pos` (or the cursor). Each file lands where it was dropped as
 * soon as its own upload finishes; a failed one is reported and skipped.
 */
export async function insertFiles(
  editor: Editor,
  issueId: string,
  files: File[],
  pos: number | null,
  onError: (message: string) => void,
): Promise<void> {
  for (const file of files) {
    try {
      const uploaded = await uploadAttachment(issueId, file);
      if (editor.isDestroyed) return;
      const at = pos ?? editor.state.selection.to;
      editor
        .chain()
        .focus()
        .insertContentAt(Math.min(at, editor.state.doc.content.size), uploadedContent(uploaded))
        .run();
    } catch (err) {
      onError((err as Error).message);
    }
  }
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(n < 10 * 1024 ? 1 : 0)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}
