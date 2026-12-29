import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { AUTHORS_MAP, recordAuthors } from "../../index.ts";

/** An edit made in a browser's own copy of the doc, as the update the server receives. */
function aBrowserEdit(server: Y.Doc, text: string) {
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

const clientIdsOf = (doc: Y.Doc, user: string) =>
  (doc.getMap<Y.Map<unknown>>(AUTHORS_MAP).get(user)?.get("ids") as Y.Array<number>)?.toArray();

describe("Who wrote what in a shared document", () => {
  it("credits a new browser's edits to the person whose connection sent them", () => {
    const server = new Y.Doc();
    const alice = aBrowserEdit(server, "a");
    expect(recordAuthors(server, alice.update, "alice")).toEqual([alice.client.clientID]);
  });

  it("records each browser once, even when its update arrives again", () => {
    const server = new Y.Doc();
    const alice = aBrowserEdit(server, "a");
    recordAuthors(server, alice.update, "alice");
    // The same client again (or the server's own write echoing back) adds nothing
    expect(recordAuthors(server, alice.update, "alice")).toEqual([]);
  });

  it("keeps every browser a person edited from, apart from other people's", () => {
    // Given Alice edits, then Bob, then Alice from a second browser
    const server = new Y.Doc();
    const alice = aBrowserEdit(server, "a");
    recordAuthors(server, alice.update, "alice");
    const bob = aBrowserEdit(server, "b");
    recordAuthors(server, bob.update, "bob");
    const aliceAgain = aBrowserEdit(server, "c");
    recordAuthors(server, aliceAgain.update, "alice");
    expect(clientIdsOf(server, "alice")).toEqual([
      alice.client.clientID,
      aliceAgain.client.clientID,
    ]);
    expect(clientIdsOf(server, "bob")).toEqual([bob.client.clientID]);
  });

  it("reaches other browsers in the layout Yjs reads authors from (PermanentUserData)", () => {
    const server = new Y.Doc();
    const alice = aBrowserEdit(server, "a");
    recordAuthors(server, alice.update, "alice");
    // When another browser loads the document
    const browser = new Y.Doc();
    Y.applyUpdate(browser, Y.encodeStateAsUpdate(server));
    // Then it can tell Alice wrote her part
    const authors = new Y.PermanentUserData(browser);
    expect(authors.getUserByClientId(alice.client.clientID)).toBe("alice");
  });
});
