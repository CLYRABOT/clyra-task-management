import { describe, expect, it } from "vitest";
import { chordOf, chordsOf, formatShortcut } from "../../shortcuts.ts";

const key = (init: Partial<KeyboardEvent>) =>
  ({ ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...init }) as KeyboardEvent;

describe("shortcuts", () => {
  it("names chords by physical key", () => {
    expect(chordOf(key({ code: "KeyG", key: "g" }))).toBe("g");
    // Alt+Shift+Q types "Œ" on macOS; the code still says Q.
    expect(chordOf(key({ code: "KeyQ", key: "Œ", altKey: true, shiftKey: true }))).toBe(
      "alt+shift+q",
    );
    expect(chordOf(key({ code: "Digit3", key: "3" }))).toBe("3");
    expect(chordOf(key({ code: "Escape", key: "Escape" }))).toBe("escape");
  });

  it("formats keys for display", () => {
    expect(formatShortcut("g i")).toEqual(["G", "I"]);
    expect(formatShortcut("alt+shift+q")).toEqual(["Alt+Shift+Q"]);
  });
});

describe("shortcuts typed as symbols", () => {
  it("lets a '#' shortcut match Shift+3, the key that types # on a US layout (IS11)", () => {
    expect(chordsOf(key({ code: "Digit3", key: "#", shiftKey: true }))).toContain("#");
  });

  it("lets a '#' shortcut match a keyboard with its own # key", () => {
    expect(chordsOf(key({ code: "Backslash", key: "#" }))).toContain("#");
  });

  it("doesn't turn Ctrl or Alt combinations into symbols", () => {
    expect(chordsOf(key({ code: "Digit3", key: "#", shiftKey: true, ctrlKey: true }))).toEqual([
      "ctrl+shift+3",
    ]);
  });

  it("leaves letters and digits to their physical key", () => {
    expect(chordsOf(key({ code: "KeyG", key: "g" }))).toEqual(["g"]);
  });
});
