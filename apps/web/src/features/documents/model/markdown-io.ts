/**
 * Markdown import and export (DOC22), without any I/O, so it can be tested on its own.
 *
 * Layout, both ways: a page is `Title.md`, and its sub-pages sit in a folder of the same name next
 * to it (`Title/Child.md`). On import a folder without a matching `.md` becomes an empty page, a
 * leading `# Heading` names the page, images are referenced relative to the markdown file, and
 * pages deeper than five levels move up to the fifth.
 */
import { MAX_DOCUMENT_DEPTH, MAX_IMPORT_MARKDOWN } from "@clyra/domain";

export type ImportFile = { path: string; text?: string; bytes?: Uint8Array };

export type ImportPage = { key: string; parent: string | null; title: string; markdown: string };

export type ImportPlan = {
  pages: ImportPage[];
  /** Images found in archives, by normalized path, to upload before the pages go out. */
  images: Map<string, Uint8Array>;
  /** Titles of pages moved up because they were nested deeper than five levels. */
  movedUp: string[];
};

const MARKDOWN = /\.(md|markdown)$/i;
const IMAGE = /\.(png|jpe?g|gif|webp)$/i;
const IGNORED = /(^|\/)(__MACOSX|\.[^/]*)(\/|$)/;

const stripExt = (name: string) => name.replace(MARKDOWN, "");
const baseName = (path: string) => path.slice(path.lastIndexOf("/") + 1);
const dirName = (path: string) => (path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "");

/** `a/./b/../c` → `a/c`; leading slashes and backslashes are normalized too. */
export function normalizePath(path: string): string {
  const out: string[] = [];
  for (const part of path.replace(/\\/g, "/").split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") out.pop();
    else out.push(part);
  }
  return out.join("/");
}

/** A leading `# Heading` is the page's title; the rest is its body. */
export function splitTitle(markdown: string, fallback: string): { title: string; body: string } {
  const text = markdown.replace(/^\uFEFF/, "");
  const m = /^\s*#\s+(.+?)\s*#*\s*(?:\r?\n|$)/.exec(text);
  if (!m?.[1]) return { title: fallback, body: text.trim() };
  return { title: m[1].trim(), body: text.slice(m[0].length).trim() };
}

/** Point `![alt](relative.png)` at uploaded copies; anything else stays as written. */
export function rewriteImages(
  markdown: string,
  dir: string,
  urlOf: (path: string) => string | undefined,
): string {
  return markdown.replace(
    /(!\[[^\]]*\]\()\s*<?([^)\s>]+)>?((?:\s+"[^"]*")?\s*\))/g,
    (whole, open: string, src: string, close: string) => {
      if (/^([a-z][a-z0-9+.-]*:|\/\/|\/|#)/i.test(src)) return whole;
      let decoded = src;
      try {
        decoded = decodeURIComponent(src);
      } catch {
        // A stray % is just part of the name.
      }
      const url = urlOf(normalizePath(dir ? `${dir}/${decoded}` : decoded));
      return url ? `${open}${url}${close}` : whole;
    },
  );
}

/** Turn dropped files (and unpacked archives) into pages in creation order. */
export function planImport(files: ImportFile[]): ImportPlan {
  const images = new Map<string, Uint8Array>();
  type Node = { key: string; title: string; markdown: string; dir: string };
  const nodes = new Map<string, Node>();
  const ensureFolders = (path: string) => {
    const parts = path.split("/");
    for (let i = 1; i < parts.length; i++) {
      const key = parts.slice(0, i).join("/");
      if (!nodes.has(key))
        nodes.set(key, { key, title: parts[i - 1] ?? key, markdown: "", dir: "" });
    }
  };
  for (const f of files) {
    const path = normalizePath(f.path);
    if (!path || IGNORED.test(path)) continue;
    if (IMAGE.test(path) && f.bytes) {
      images.set(path, f.bytes);
      continue;
    }
    if (!MARKDOWN.test(path) || f.text === undefined) continue;
    const key = stripExt(path);
    ensureFolders(key);
    const { title, body } = splitTitle(f.text, stripExt(baseName(path)));
    nodes.set(key, { key, title, markdown: body, dir: dirName(path) });
  }

  // Parents before children; siblings in name order, as a file browser shows them.
  const ordered = [...nodes.values()].sort((a, b) => {
    const da = a.key.split("/").length;
    const db = b.key.split("/").length;
    return da - db || a.key.localeCompare(b.key, undefined, { numeric: true });
  });
  const depthOf = new Map<string, number>();
  const parentOf = new Map<string, string | null>();
  const movedUp: string[] = [];
  const pages: ImportPage[] = [];
  for (const n of ordered) {
    let parent: string | null = dirName(n.key) || null;
    // Too deep: hang it under the ancestor at level four, so it lands on level five.
    while (parent !== null && (depthOf.get(parent) ?? 0) >= MAX_DOCUMENT_DEPTH)
      parent = parentOf.get(parent) ?? null;
    if (parent !== (dirName(n.key) || null)) movedUp.push(n.title);
    depthOf.set(n.key, parent === null ? 1 : (depthOf.get(parent) ?? 0) + 1);
    parentOf.set(n.key, parent);
    pages.push({
      key: n.key,
      parent,
      title: n.title.slice(0, 255),
      markdown: n.markdown.slice(0, MAX_IMPORT_MARKDOWN),
    });
  }
  return { pages, images, movedUp };
}

/** Image references of each page resolved to uploaded URLs. */
export function withImageUrls(
  plan: ImportPlan,
  files: ImportFile[],
  urlOf: (path: string) => string | undefined,
): ImportPage[] {
  const dirOf = new Map<string, string>();
  for (const f of files) {
    const path = normalizePath(f.path);
    if (MARKDOWN.test(path)) dirOf.set(stripExt(path), dirName(path));
  }
  return plan.pages.map((p) => ({
    ...p,
    markdown: rewriteImages(p.markdown, dirOf.get(p.key) ?? "", urlOf),
  }));
}

/** A name a file system accepts, kept readable. */
export function safeFileName(title: string): string {
  const cleaned = [...title]
    .map((ch) => (ch.charCodeAt(0) < 32 ? " " : ch))
    .join("")
    .replace(/[\\/:*?"<>|]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[. ]+$/, "")
    .slice(0, 100);
  return cleaned || "Untitled";
}

export type ExportPage = { id: string; title: string; parentId: string | null; sortOrder: number };

/**
 * The files of a page and everything under it: `Title.md`, then `Title/…` for its pages. Names
 * that would clash among siblings get " (2)", " (3)"….
 */
export function exportFiles(
  pages: ExportPage[],
  rootId: string,
  markdownOf: (id: string) => string,
): { path: string; text: string }[] {
  const children = new Map<string, ExportPage[]>();
  for (const p of pages)
    if (p.parentId) children.set(p.parentId, [...(children.get(p.parentId) ?? []), p]);
  const out: { path: string; text: string }[] = [];
  const visit = (page: ExportPage, dir: string, name: string) => {
    const title = page.title || "Untitled";
    const body = markdownOf(page.id).trim();
    out.push({ path: `${dir}${name}.md`, text: `# ${title}\n\n${body}${body ? "\n" : ""}` });
    const kids = (children.get(page.id) ?? []).sort((a, b) => a.sortOrder - b.sortOrder);
    const used = new Set<string>();
    for (const kid of kids) {
      const base = safeFileName(kid.title);
      let n = base;
      for (let i = 2; used.has(n.toLowerCase()); i++) n = `${base} (${i})`;
      used.add(n.toLowerCase());
      visit(kid, `${dir}${name}/`, n);
    }
  };
  const root = pages.find((p) => p.id === rootId);
  if (root) visit(root, "", safeFileName(root.title));
  return out;
}
