import { z } from "zod";

/** Largest file one upload may carry. */
export const MAX_ATTACHMENT_BYTES = 25 * 1024 * 1024;

/** Image types shown inline. Anything else is offered as a download. */
export const INLINE_IMAGE_TYPES = ["image/png", "image/jpeg", "image/gif", "image/webp"] as const;

/** Keep a file name safe to show and to put in a URL path and a Content-Disposition header. */
export function cleanFileName(name: string): string {
  const cleaned = [...name.normalize("NFC")]
    .filter((ch) => {
      const code = ch.charCodeAt(0);
      return code >= 0x20 && code !== 0x7f && !'\\/"'.includes(ch);
    })
    .join("")
    .trim()
    .slice(0, 200);
  return cleaned || "file";
}

export const attachmentInputSchema = z.object({
  id: z.uuid(),
  issueId: z.uuid(),
  name: z.string().min(1).max(200),
  contentType: z.string().min(1).max(200),
  size: z
    .number()
    .int()
    .positive("The file is empty")
    .max(MAX_ATTACHMENT_BYTES, "Max file size is 25 MB"),
});
export type AttachmentInput = z.infer<typeof attachmentInputSchema>;
