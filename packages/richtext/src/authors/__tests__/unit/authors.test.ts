import { getSchema } from "@tiptap/core";
import { prosemirrorJSONToYDoc, yXmlFragmentToProseMirrorRootNode } from "@tiptap/y-tiptap";
import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { FRAGMENT } from "../../../convert/index.ts";
import { editorExtensions } from "../../../schema/index.ts";
import { authorRanges, clientAuthors } from "../../authors.ts";

const schema = getSchema(editorExtensions());

function mapUser(doc: Y.Doc, userId: string, client: number) {
  const users = doc.getMap<Y.Map<unknown>>("users");
  const user = new Y.Map<unknown>();
  user.set("ids", Y.Array.from([client]));
  user.set("ds", new Y.Array());
  users.set(userId, user);
}

describe("author ranges", () => {
  // Alice writes two paragraphs (one with a mention); Bob adds bold text to the first.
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
  const pm = yXmlFragmentToProseMirrorRootNode(fragment, schema);

  it("attributes each run of text to the user whose client typed it", () => {
    expect(authorRanges(fragment, pm, clientAuthors(bob))).toEqual([
      { from: 1, to: 6, userId: "alice" },
      { from: 6, to: 12, userId: "bob" },
      { from: 15, to: 18, userId: "alice" },
    ]);
    expect(pm.textBetween(6, 12)).toBe(" world");
    expect(pm.textBetween(15, 18)).toBe(" hi");
  });

  it("skips unmapped clients and gives up when the documents disagree", () => {
    const onlyBob = (c: number) => (c === bob.clientID ? "bob" : null);
    expect(authorRanges(fragment, pm, onlyBob)).toEqual([{ from: 6, to: 12, userId: "bob" }]);
    const other = schema.node("doc", null, [schema.node("paragraph", null, schema.text("x"))]);
    expect(authorRanges(fragment, other, onlyBob)).toBeNull();
  });
});
