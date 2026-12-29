/**
 * Git branch names for issues (Copy git branch name, Ctrl/Cmd+Shift+.). The format is a workspace
 * setting so everyone's branches look alike and pull requests can be matched to issues by the
 * identifier in them.
 */

export const GIT_BRANCH_FORMATS = [
  "username/identifier-title",
  "identifier-title",
  "username/identifier",
  "identifier",
] as const;
export type GitBranchFormat = (typeof GIT_BRANCH_FORMATS)[number];

export const DEFAULT_GIT_BRANCH_FORMAT: GitBranchFormat = "username/identifier-title";

/** Long titles are cut at a word, so branch names stay easy to type and read. */
const MAX_TITLE = 48;

/** Lowercase ASCII words joined by dashes: "Fix the café bug!" → "fix-the-cafe-bug". */
export function branchSlug(text: string): string {
  return text
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function shortTitle(title: string): string {
  const slug = branchSlug(title);
  if (slug.length <= MAX_TITLE) return slug;
  const cut = slug.slice(0, MAX_TITLE + 1);
  const end = cut.lastIndexOf("-");
  return (end > 0 ? cut.slice(0, end) : slug.slice(0, MAX_TITLE)).replace(/-+$/, "");
}

/**
 * The branch name for an issue. `username` is the person copying it (their handle, or their name
 * when they have none); formats that start with it drop the prefix if it slugs to nothing.
 */
export function gitBranchName(input: {
  format: GitBranchFormat;
  identifier: string;
  title: string;
  username: string | null;
}): string {
  const id = branchSlug(input.identifier);
  const title = shortTitle(input.title);
  const withTitle = input.format.endsWith("-title") && title ? `${id}-${title}` : id;
  const user = input.format.startsWith("username/") ? branchSlug(input.username ?? "") : "";
  return user ? `${user}/${withTitle}` : withTitle;
}
