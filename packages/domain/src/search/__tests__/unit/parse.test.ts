import { describe, expect, it } from "vitest";
import { isExactIdentifier, parseSearchQuery } from "../../parse.ts";

describe("parseSearchQuery", () => {
  it("finds identifiers in both forms, case-insensitive", () => {
    const q = parseSearchQuery("ENG-12 eng13 Web-7");
    expect(q.ids.map((i) => i.identifier)).toEqual(["ENG-12", "ENG-13", "WEB-7"]);
    expect(q.terms).toEqual([]);
  });

  it("keeps quoted phrases and drops stop words from the rest", () => {
    const q = parseSearchQuery('fix the "login page" for mobile');
    expect(q.phrases).toEqual(["login page"]);
    expect(q.terms).toEqual(["fix", "mobile"]);
  });

  it("collects @mentions and strips punctuation", () => {
    const q = parseSearchQuery("crash, @ada @Eng-team (sync)!");
    expect(q.mentions).toEqual(["ada", "eng-team"]);
    expect(q.terms).toEqual(["crash", "sync"]);
  });

  it("treats an unmatched quote as text and dedupes", () => {
    const q = parseSearchQuery('"open quote crash crash');
    expect(q.terms).toEqual(["open", "quote", "crash"]);
  });

  it("knows a bare identifier", () => {
    expect(isExactIdentifier(parseSearchQuery(" eng-4 "))).toBe(true);
    expect(isExactIdentifier(parseSearchQuery("eng-4 bug"))).toBe(false);
  });

  it("never throws on any input", () => {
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
      const q = parseSearchQuery(s);
      expect(Array.isArray(q.terms)).toBe(true);
    }
    expect(parseSearchQuery(undefined as unknown as string).terms).toEqual([]);
  });
});
