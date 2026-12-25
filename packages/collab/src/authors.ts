import * as Y from "yjs";

/**
 * Who wrote what in a document (DOC19), in the `Y.PermanentUserData` layout: a `users` map from
 * user id to `{ ids: Y.Array<clientId>, ds: Y.Array }`. Browsers read it to colour text by
 * author. The server fills it from the authenticated connection a change arrived on, so a
 * client never has to claim an identity. Deletions aren't tracked (`ds` stays empty): only
 * inserted text is attributed.
 */
export const AUTHORS_MAP = "users";

/** The server's own writes to the map, told apart so they aren't attributed again. */
export const AUTHORS_ORIGIN = { source: "local", skipStoreHooks: false } as const;

const known = new WeakMap<Y.Doc, Set<number>>();

function knownClients(doc: Y.Doc): Set<number> {
  let set = known.get(doc);
  if (!set) {
    set = new Set();
    for (const user of doc.getMap<Y.Map<unknown>>(AUTHORS_MAP).values()) {
      const ids = user.get("ids");
      if (ids instanceof Y.Array) for (const id of ids.toArray()) set.add(id as number);
    }
    known.set(doc, set);
  }
  return set;
}

/** Map the Yjs client ids that made `update` to `principalId`, when not mapped already. */
export function recordAuthors(doc: Y.Doc, update: Uint8Array, principalId: string): number[] {
  const seen = knownClients(doc);
  const fresh = new Set<number>();
  for (const struct of Y.decodeUpdate(update).structs) {
    const client = struct.id.client;
    if (!seen.has(client)) fresh.add(client);
  }
  if (!fresh.size) return [];
  const ids = [...fresh];
  for (const id of ids) seen.add(id);
  const users = doc.getMap<Y.Map<unknown>>(AUTHORS_MAP);
  doc.transact(() => {
    let user = users.get(principalId);
    if (!user) {
      user = new Y.Map<unknown>();
      user.set("ids", new Y.Array<number>());
      user.set("ds", new Y.Array<Uint8Array>());
      users.set(principalId, user);
    }
    (user.get("ids") as Y.Array<number>).push(ids);
  }, AUTHORS_ORIGIN);
  return ids;
}
