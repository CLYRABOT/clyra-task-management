import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { AUTHORS_MAP, recordAuthors } from "../../authors.ts";

/** An edit made in a browser's own doc, as the update the server receives. */
function edit(server: Y.Doc, text: string) {
  const client = new Y.Doc();
  Y.applyUpdate(client, Y.encodeStateAsUpdate(server));
  let update: Uint8Array = new Uint8Array();
  client.on("update", (u: Uint8Array) => {
    update = u;
  });
  client.getText("t").insert(0, text);
  Y.applyUpdate(server, update);
  return { client, update };
}

const idsOf = (doc: Y.Doc, user: string) =>
  (doc.getMap<Y.Map<unknown>>(AUTHORS_MAP).get(user)?.get("ids") as Y.Array<number>)?.toArray();

describe("recordAuthors", () => {
  it("maps each new client to the user whose connection sent it, once", () => {
    const server = new Y.Doc();
    const a = edit(server, "a");
    expect(recordAuthors(server, a.update, "alice")).toEqual([a.client.clientID]);
    // The same client again (or the server's own write echoing back) adds nothing.
    expect(recordAuthors(server, a.update, "alice")).toEqual([]);
    const b = edit(server, "b");
    recordAuthors(server, b.update, "bob");
    const a2 = edit(server, "c");
    recordAuthors(server, a2.update, "alice");
    expect(idsOf(server, "alice")).toEqual([a.client.clientID, a2.client.clientID]);
    expect(idsOf(server, "bob")).toEqual([b.client.clientID]);
  });

  it("the map reaches browsers in the PermanentUserData layout", () => {
    const server = new Y.Doc();
    const a = edit(server, "a");
    recordAuthors(server, a.update, "alice");
    const browser = new Y.Doc();
    Y.applyUpdate(browser, Y.encodeStateAsUpdate(server));
    const pud = new Y.PermanentUserData(browser);
    expect(pud.getUserByClientId(a.client.clientID)).toBe("alice");
  });
});
