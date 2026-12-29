import type { JSONContent } from "@clyra/richtext";
import { describe, expect, it } from "vitest";
import { type CommentBoxControls, sendComment } from "../../editor/comment-send.ts";

const text = (s: string): JSONContent => ({
  type: "doc",
  content: [{ type: "paragraph", content: [{ type: "text", text: s }] }],
});

/** A comment box holding some text, as a person sees it. */
function aBox(initial: JSONContent | null) {
  let content = initial;
  const box: CommentBoxControls = {
    isEmpty: () => content === null,
    clear: () => {
      content = null;
    },
    setContent: (b) => {
      content = b;
    },
  };
  return { box, shows: () => content, types: (s: string) => box.setContent(text(s)) };
}

const refused = () => Promise.reject(new Error("Issue is archived"));

describe("Comments: sending a new comment", () => {
  it("clears the box as soon as the comment is sent", async () => {
    // Given a box with a comment written in it
    const { box, shows } = aBox(text("Looks good"));
    let seenWhileSending: JSONContent | null = text("unset");
    // When it's sent and the server is still answering
    await sendComment(text("Looks good"), box, () => {
      seenWhileSending = shows();
    });
    // Then the box was already empty
    expect(seenWhileSending).toBeNull();
  });

  it("keeps the box empty once the server accepts the comment", async () => {
    const { box, shows } = aBox(text("Looks good"));
    const result = await sendComment(text("Looks good"), box, async () => {});
    expect(result).toBeNull();
    expect(shows()).toBeNull();
  });

  it("puts the text back in the box when the server refuses the comment", async () => {
    // Given a written comment
    const { box, shows } = aBox(text("Looks good"));
    // When the server refuses it
    const result = await sendComment(text("Looks good"), box, refused);
    // Then the words are back, ready to send again, and the reason is reported
    expect(shows()).toEqual(text("Looks good"));
    expect(result).toMatchObject({ restored: true, error: new Error("Issue is archived") });
  });

  it("doesn't overwrite a new comment typed while the refused one was sending", async () => {
    // Given a comment sent, and a new one typed before the server answers
    const { box, shows, types } = aBox(text("First"));
    const result = await sendComment(text("First"), box, async () => {
      types("Second");
      throw new Error("Issue is archived");
    });
    // Then the new text stays and the caller is told the old one wasn't put back
    expect(shows()).toEqual(text("Second"));
    expect(result).toMatchObject({ restored: false });
  });
});
