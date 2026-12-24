import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { newId } from "@clyra/domain";

/** Where uploaded files live. Local disk now; an S3 implementation slots in behind this interface. */
export interface FileStore {
  put(bytes: Uint8Array, contentType: string): Promise<string>;
  get(name: string): Promise<{ bytes: Uint8Array; contentType: string } | null>;
  /** Private files (attachments), stored under their row id. Served only after a permission check. */
  putPrivate(id: string, bytes: Uint8Array): Promise<void>;
  getPrivate(id: string): Promise<Uint8Array | null>;
  removePrivate(id: string): Promise<void>;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const EXT: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "image/gif": "gif",
};
const TYPE = Object.fromEntries(Object.entries(EXT).map(([t, e]) => [e, t]));

export function localFileStore(dir: string): FileStore {
  // Outside the public uploads folder: nothing serves this directory directly.
  const privateDir = join(dir, "..", "attachments");
  return {
    async putPrivate(id, bytes) {
      if (!UUID.test(id)) throw new Error("bad id");
      await mkdir(privateDir, { recursive: true });
      await writeFile(join(privateDir, id), bytes);
    },
    async getPrivate(id) {
      if (!UUID.test(id)) return null;
      try {
        return await readFile(join(privateDir, id));
      } catch {
        return null;
      }
    },
    async removePrivate(id) {
      if (!UUID.test(id)) return;
      await rm(join(privateDir, id), { force: true });
    },
    async put(bytes, contentType) {
      const ext = EXT[contentType];
      if (!ext) throw new Error("unsupported type");
      await mkdir(dir, { recursive: true });
      const name = `${newId()}.${ext}`;
      await writeFile(join(dir, name), bytes);
      return name;
    },
    async get(name) {
      if (!/^[0-9a-f-]{36}\.(png|jpg|webp|gif)$/.test(name)) return null; // no path traversal
      try {
        const bytes = await readFile(join(dir, name));
        return {
          bytes,
          contentType: TYPE[name.split(".").pop() ?? ""] ?? "application/octet-stream",
        };
      } catch {
        return null;
      }
    },
  };
}

export const IMAGE_TYPES = Object.keys(EXT);

/** Detect the real image type from magic bytes; never trust the client's Content-Type. */
export function sniffImageType(b: Uint8Array): string | null {
  const starts = (...sig: number[]) => sig.every((v, i) => b[i] === v);
  if (starts(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return "image/png";
  if (starts(0xff, 0xd8, 0xff)) return "image/jpeg";
  if (starts(0x47, 0x49, 0x46, 0x38)) return "image/gif";
  if (
    starts(0x52, 0x49, 0x46, 0x46) &&
    b[8] === 0x57 &&
    b[9] === 0x45 &&
    b[10] === 0x42 &&
    b[11] === 0x50
  )
    return "image/webp";
  return null;
}
export const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
