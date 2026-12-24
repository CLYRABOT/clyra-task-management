/**
 * Local copies of co-edited documents (IndexedDB, one database per document). Kept apart from the
 * editor so signing out can clear them without loading the editor's code.
 */
export const LOCAL_PREFIX = "clyra-doc:";

/** Delete every local document copy (sign-out). */
export async function clearLocalDocs(): Promise<void> {
  if (typeof indexedDB === "undefined" || !indexedDB.databases) return;
  const dbs = await indexedDB.databases();
  await Promise.all(
    dbs
      .filter((d) => d.name?.startsWith(LOCAL_PREFIX))
      .map(
        (d) =>
          new Promise<void>((resolve) => {
            const req = indexedDB.deleteDatabase(d.name as string);
            req.onsuccess = req.onerror = req.onblocked = () => resolve();
          }),
      ),
  );
}
