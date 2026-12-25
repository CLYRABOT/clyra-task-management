import { z } from "zod";

export const TEAM_RESOURCE_KINDS = ["link", "issue", "project"] as const;
export type TeamResourceKind = (typeof TEAM_RESOURCE_KINDS)[number];

/** A link, issue or project pinned to a team's home page. */
export type SyncedTeamResource = {
  id: string;
  workspaceId: string;
  teamId: string;
  kind: TeamResourceKind;
  url: string | null;
  title: string | null;
  targetId: string | null;
  sortOrder: number;
  createdBy: string | null;
  createdAt: string;
};

const httpUrl = z
  .string()
  .trim()
  .min(1, "Enter a link")
  .max(2048, "That link is too long")
  .transform((v) => (/^[a-z][a-z0-9+.-]*:/i.test(v) ? v : `https://${v}`))
  .refine((v) => {
    try {
      const u = new URL(v);
      return u.protocol === "http:" || u.protocol === "https:";
    } catch {
      return false;
    }
  }, "Enter a web address, like https://example.com");

/** Pin something to a team: a web link with an optional label, or an issue or project. */
export const pinTeamResourceSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("link"),
    url: httpUrl,
    title: z
      .string()
      .trim()
      .max(120, "At most 120 characters")
      .optional()
      .transform((v) => v || null),
  }),
  z.object({ kind: z.literal("issue"), targetId: z.uuid() }),
  z.object({ kind: z.literal("project"), targetId: z.uuid() }),
]);
export type PinTeamResourceInput = z.input<typeof pinTeamResourceSchema>;
