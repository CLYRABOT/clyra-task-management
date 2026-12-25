import { z } from "zod";

/**
 * Favorites: personal shortcuts in the sidebar, optionally grouped in folders. Only their owner
 * sees them (the `user:` sync group).
 */

export const TEAM_ISSUE_VIEWS = ["all", "active", "backlog"] as const;
export type TeamIssueView = (typeof TEAM_ISSUE_VIEWS)[number];

export const FAVORITE_PAGES = ["my_issues", "projects", "initiatives"] as const;
export type FavoritePage = (typeof FAVORITE_PAGES)[number];

/** What a favorite points at. One shape per kind, so a target can't be half-specified. */
export const favoriteTargetSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("issue"), issueId: z.uuid() }),
  z.object({ kind: z.literal("project"), projectId: z.uuid() }),
  z.object({ kind: z.literal("initiative"), initiativeId: z.uuid() }),
  z.object({ kind: z.literal("cycle"), cycleId: z.uuid() }),
  z.object({ kind: z.literal("team_issues"), teamId: z.uuid(), view: z.enum(TEAM_ISSUE_VIEWS) }),
  z.object({ kind: z.literal("page"), view: z.enum(FAVORITE_PAGES) }),
  z.object({ kind: z.literal("document"), documentId: z.uuid() }),
  z.object({ kind: z.literal("view"), viewId: z.uuid() }),
]);
export type FavoriteTarget = z.infer<typeof favoriteTargetSchema>;
export type FavoriteKind = FavoriteTarget["kind"];

const sortOrder = z.number().finite();

export const createFavoriteSchema = z.object({
  id: z.uuid(),
  target: favoriteTargetSchema,
  folderId: z.uuid().nullable().optional(),
  /** Defaults to the end of the list. */
  sortOrder: sortOrder.optional(),
});
export type CreateFavoriteInput = z.input<typeof createFavoriteSchema>;

/** Move a favorite: into or out of a folder, and/or to a new place. */
export const moveFavoriteSchema = z
  .object({ folderId: z.uuid().nullable().optional(), sortOrder: sortOrder.optional() })
  .refine((v) => v.folderId !== undefined || v.sortOrder !== undefined, "Nothing to change");
export type MoveFavoriteInput = z.input<typeof moveFavoriteSchema>;

export const favoriteFolderNameSchema = z
  .string()
  .trim()
  .min(1, "Name the folder")
  .max(80, "Keep it under 80 characters");

export const createFavoriteFolderSchema = z.object({
  id: z.uuid(),
  name: favoriteFolderNameSchema,
  sortOrder: sortOrder.optional(),
});
export type CreateFavoriteFolderInput = z.input<typeof createFavoriteFolderSchema>;

export const updateFavoriteFolderSchema = z
  .object({ name: favoriteFolderNameSchema.optional(), sortOrder: sortOrder.optional() })
  .refine((v) => v.name !== undefined || v.sortOrder !== undefined, "Nothing to change");
export type UpdateFavoriteFolderInput = z.input<typeof updateFavoriteFolderSchema>;

export type SyncedFavorite = {
  id: string;
  workspaceId: string;
  userId: string;
  folderId: string | null;
  sortOrder: number;
  kind: FavoriteKind;
  issueId: string | null;
  projectId: string | null;
  initiativeId: string | null;
  cycleId: string | null;
  teamId: string | null;
  documentId: string | null;
  viewId: string | null;
  view: string | null;
  createdAt: string;
};

export type SyncedFavoriteFolder = {
  id: string;
  workspaceId: string;
  userId: string;
  name: string;
  sortOrder: number;
  createdAt: string;
};

/** Whether a stored favorite points at `target`: how the star knows it's lit. */
export function favoriteMatches(f: SyncedFavorite, target: FavoriteTarget): boolean {
  if (f.kind !== target.kind) return false;
  switch (target.kind) {
    case "issue":
      return f.issueId === target.issueId;
    case "project":
      return f.projectId === target.projectId;
    case "initiative":
      return f.initiativeId === target.initiativeId;
    case "cycle":
      return f.cycleId === target.cycleId;
    case "team_issues":
      return f.teamId === target.teamId && f.view === target.view;
    case "page":
      return f.view === target.view;
    case "document":
      return f.documentId === target.documentId;
    case "view":
      return f.viewId === target.viewId;
  }
}
