import { z } from "zod";

/** A rich text document. Its content is checked against the editor schema on the server. */
export const docBodySchema = z
  .object({ type: z.literal("doc") })
  .catchall(z.unknown())
  .transform((v) => v as Record<string, unknown>);
