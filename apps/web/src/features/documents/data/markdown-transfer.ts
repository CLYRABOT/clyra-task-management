/**
 * The browser side of Markdown import and export (DOC22): reading files and zips, uploading
 * images, calling the import endpoint, and handing the user a download. Zips are built and read
 * here with fflate so the server only ever sees markdown.
 */
import type { SyncedDocument } from "@clyra/domain";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { fetchDocumentMarkdown } from "#/features/issues/index.ts";
import { api, uploadImage } from "#/shared/lib/api.ts";
import {
  exportFiles,
  type ImportFile,
  normalizePath,
  planImport,
  safeFileName,
  withImageUrls,
} from "../model/markdown-io.ts";

const IMAGE_TYPES: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
};

function download(name: string, blob: Blob) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** One `.md` for a page on its own, a zip of the whole tree when it has sub-pages. */
export async function exportDocumentMarkdown(
  workspaceId: string,
  rootId: string,
  docs: SyncedDocument[],
): Promise<void> {
  const live = docs.filter((d) => !d.deletedAt);
  const ids = new Set([rootId]);
  for (let grew = true; grew; ) {
    grew = false;
    for (const d of live)
      if (d.parentId && ids.has(d.parentId) && !ids.has(d.id)) {
        ids.add(d.id);
        grew = true;
      }
  }
  const pages = live.filter((d) => ids.has(d.id));
  const bodies = new Map(
    await Promise.all(
      pages.map(async (p) => [p.id, await fetchDocumentMarkdown(workspaceId, p.id)] as const),
    ),
  );
  const files = exportFiles(pages, rootId, (id) => bodies.get(id) ?? "");
  const [first] = files;
  if (!first) return;
  if (files.length === 1) {
    download(first.path, new Blob([first.text], { type: "text/markdown;charset=utf-8" }));
    return;
  }
  const zip = zipSync(Object.fromEntries(files.map((f) => [f.path, strToU8(f.text)])));
  const root = pages.find((p) => p.id === rootId);
  download(
    `${safeFileName(root?.title ?? "")}.zip`,
    new Blob([zip as Uint8Array<ArrayBuffer>], { type: "application/zip" }),
  );
}

async function readFiles(input: File[]): Promise<ImportFile[]> {
  const out: ImportFile[] = [];
  for (const file of input) {
    if (/\.zip$/i.test(file.name)) {
      const entries = unzipSync(new Uint8Array(await file.arrayBuffer()));
      for (const [path, bytes] of Object.entries(entries)) {
        if (path.endsWith("/")) continue;
        out.push(
          /\.(md|markdown)$/i.test(path) ? { path, text: strFromU8(bytes) } : { path, bytes },
        );
      }
    } else {
      // A picked folder carries its relative path; a plain file only its name.
      const path = (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name;
      out.push({ path, text: await file.text() });
    }
  }
  return out;
}

export type ImportResult = { count: number; movedUp: string[]; skippedImages: number };

/** Imports the picked files into My documents. Images that fail to upload stay as their path. */
export async function importMarkdownFiles(
  workspaceId: string,
  input: File[],
): Promise<ImportResult> {
  const files = await readFiles(input);
  const plan = planImport(files);
  if (plan.pages.length === 0) throw new Error("No Markdown files found");
  const urls = new Map<string, string>();
  let skippedImages = 0;
  for (const [path, bytes] of plan.images) {
    const name = path.slice(path.lastIndexOf("/") + 1);
    const ext = name.slice(name.lastIndexOf(".") + 1).toLowerCase();
    try {
      const file = new File([bytes as Uint8Array<ArrayBuffer>], name, {
        type: IMAGE_TYPES[ext] ?? "application/octet-stream",
      });
      urls.set(normalizePath(path), await uploadImage(file));
    } catch {
      skippedImages++;
    }
  }
  const pages = withImageUrls(plan, files, (p) => urls.get(normalizePath(p)));
  const res = await api<{ count: number }>(`/api/v1/workspaces/${workspaceId}/documents/import`, {
    body: { pages },
  });
  return { count: res.count, movedUp: plan.movedUp, skippedImages };
}
