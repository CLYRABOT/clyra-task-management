import { describe, expect, it } from "vitest";
import { parseRichDocName, richDocName } from "../../../index.ts";

const id = "01937f6e-1111-7abc-8def-0123456789ab";

describe("Rich text: document names", () => {
  it("names an issue's description and reads the name back", () => {
    expect(parseRichDocName(richDocName({ kind: "issue", id, field: "description" }))).toEqual({
      kind: "issue",
      id,
      field: "description",
    });
  });

  it("reads a document's body name", () => {
    expect(parseRichDocName(`document:${id}:body`)).toEqual({
      kind: "document",
      id,
      field: "body",
    });
  });

  it.each([
    ["an id that isn't a UUID", "issue:x:description"],
    ["an issue field that isn't rich text", `issue:${id}:title`],
    ["a document's description", `document:${id}:description`],
    ["an issue's body", `issue:${id}:body`],
    ["a kind that has no rich text", `team:${id}:description`],
    ["extra parts", `issue:${id}:description:extra`],
  ])("refuses a name with %s", (_case, name) => {
    expect(parseRichDocName(name)).toBeNull();
  });
});
