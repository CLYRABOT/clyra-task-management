import { describe, expect, it } from "vitest";
import { isExactIdentifier, parseSearchQuery } from "../../index.ts";

describe("Reading a search query", () => {
  it("finds issue identifiers with or without the dash, in any case", () => {
    const q = parseSearchQuery("ENG-12 eng13 Web-7");
    expect(q.ids.map((i) => i.identifier)).toEqual(["ENG-12", "ENG-13", "WEB-7"]);
  });

  it("doesn't also search identifiers as words", () => {
    expect(parseSearchQuery("ENG-12 eng13 Web-7").terms).toEqual([]);
  });

  it("keeps a quoted phrase together", () => {
    expect(parseSearchQuery('fix the "login page" for mobile').phrases).toEqual(["login page"]);
  });

  it("ignores stop words outside quotes", () => {
    expect(parseSearchQuery('fix the "login page" for mobile').terms).toEqual(["fix", "mobile"]);
  });

  it("collects @mentions, lowercased", () => {
    expect(parseSearchQuery("crash, @ada @Eng-team (sync)!").mentions).toEqual(["ada", "eng-team"]);
  });

  it("strips punctuation from words", () => {
    expect(parseSearchQuery("crash, @ada @Eng-team (sync)!").terms).toEqual(["crash", "sync"]);
  });

  it("reads an unmatched quote as plain text and searches each word once", () => {
    expect(parseSearchQuery('"open quote crash crash').terms).toEqual(["open", "quote", "crash"]);
  });

  it("knows a query that is only an identifier, so it can jump straight to the issue", () => {
    expect(isExactIdentifier(parseSearchQuery(" eng-4 "))).toBe(true);
  });

  it("doesn't treat an identifier with more words as a jump", () => {
    expect(isExactIdentifier(parseSearchQuery("eng-4 bug"))).toBe(false);
  });

  it("never fails on whatever people type", () => {
    // Given 2000 pseudo-random strings of quotes, symbols, control characters and emoji
    const alphabet = ' "@-#abcXYZ019éß\t\n!?()[]{}\\/.,;:\u0000\u{1F600}';
    let seed = 7;
    for (let i = 0; i < 2000; i++) {
      let s = "";
      seed = (seed * 48271) % 2147483647;
      const len = seed % 40;
      for (let j = 0; j < len; j++) {
        seed = (seed * 48271) % 2147483647;
        s += alphabet[seed % alphabet.length];
      }
      expect(Array.isArray(parseSearchQuery(s).terms)).toBe(true);
    }
  });

  it("reads a missing query as an empty one", () => {
    expect(parseSearchQuery(undefined as unknown as string).terms).toEqual([]);
  });
});
