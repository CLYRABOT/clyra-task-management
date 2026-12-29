import { getSchema } from "@tiptap/core";
import { prosemirrorJSONToYDoc, yXmlFragmentToProseMirrorRootNode } from "@tiptap/y-tiptap";
import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { authorRanges, clientAuthors, editorExtensions, FRAGMENT } from "../../../index.ts";

const schema = getSchema(editorExtensions());

/** Records in the document that `client` (a Yjs client id) types for `userId`. */
function mapUser(doc: Y.Doc, userId: string, client: number) {
  const users = doc.getMap<Y.Map<unknown>>("users");
  const user = new Y.Map<unknown>();
  user.set("ids", Y.Array.from([client]));
  user.set("ds", new Y.Array());
  users.set(userId, user);
}

/** Alice writes two paragraphs (one with a mention); Bob adds bold text to the first. */
function aDocumentByAliceAndBob() {
  const alice = prosemirrorJSONToYDoc(
    schema,
    {
      type: "doc",
      content: [
        { type: "paragraph", content: [{ type: "text", text: "Hello" }] },
        {
          type: "paragraph",
          content: [
            { type: "mention", attrs: { id: "u1", label: "Sam" } },
            { type: "text", text: " hi" },
          ],
        },
      ],
    },
    FRAGMENT,
  );
  const bob = new Y.Doc();
  Y.applyUpdate(bob, Y.encodeStateAsUpdate(alice));
  const first = bob.getXmlFragment(FRAGMENT).get(0) as Y.XmlElement;
  (first.get(0) as Y.XmlText).insert(5, " world", { bold: {} });
  mapUser(bob, "alice", alice.clientID);
  mapUser(bob, "bob", bob.clientID);
  const fragment = bob.getXmlFragment(FRAGMENT);
  return { doc: bob, fragment, pm: yXmlFragmentToProseMirrorRootNode(fragment, schema) };
}

describe("Rich text: who wrote which text", () => {
  it("attributes each run of text to the user whose client typed it", () => {
    const { doc, fragment, pm } = aDocumentByAliceAndBob();
    expect(authorRanges(fragment, pm, clientAuthors(doc))).toEqual([
      { from: 1, to: 6, userId: "alice" },
      { from: 6, to: 12, userId: "bob" },
      { from: 15, to: 18, userId: "alice" },
    ]);
    // The ranges cover Bob's insertion and Alice's text after the mention
    expect(pm.textBetween(6, 12)).toBe(" world");
    expect(pm.textBetween(15, 18)).toBe(" hi");
  });

  it("leaves out text from clients no user is known for", () => {
    const { doc, fragment, pm } = aDocumentByAliceAndBob();
    const onlyBob = (c: number) => (c === doc.clientID ? "bob" : null);
    expect(authorRanges(fragment, pm, onlyBob)).toEqual([{ from: 6, to: 12, userId: "bob" }]);
  });

  it("gives up when the editor's document doesn't match the stored one", () => {
    const { doc, fragment } = aDocumentByAliceAndBob();
    const other = schema.node("doc", null, [schema.node("paragraph", null, schema.text("x"))]);
    expect(authorRanges(fragment, other, clientAuthors(doc))).toBeNull();
  });
});
