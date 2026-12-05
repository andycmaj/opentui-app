import { describe, expect, test } from "bun:test";
import {
  escapeLetters,
  keyProblem,
  keyStrokes,
  startsWithTypingStroke,
  strokeInput,
} from "./key-spelling";
import { formatKey } from "./keymap-utils";

describe("key spelling", () => {
  test("a sequence's strokes split on commas; a lone comma is the comma key", () => {
    expect(keyStrokes("g,r")).toEqual(["g", "r"]);
    expect(keyStrokes("f,1")).toEqual(["f", "1"]);
    expect(keyStrokes("ctrl+\\")).toEqual(["ctrl+\\"]);
    expect(keyStrokes(",")).toEqual(["comma"]);
    expect(keyStrokes("g,comma")).toEqual(["g", "comma"]);
  });

  test("an upper-case letter is the shifted key, alt is meta", () => {
    expect(strokeInput("F")).toMatchObject({ name: "f", shift: true });
    expect(strokeInput("shift+f")).toMatchObject({ name: "f", shift: true });
    expect(strokeInput("alt+j")).toMatchObject({ name: "j", meta: true });
    expect(strokeInput("ctrl+\\")).toMatchObject({ name: "\\", ctrl: true });
    expect(strokeInput("comma")).toMatchObject({ name: "," });
    expect(strokeInput("Return")).toMatchObject({ name: "return" });
  });

  test("keys that type are the unmodified (or shifted) printable ones", () => {
    expect(startsWithTypingStroke("g,r")).toBe(true);
    expect(startsWithTypingStroke("F")).toBe(true);
    expect(startsWithTypingStroke("space")).toBe(true);
    expect(startsWithTypingStroke(":")).toBe(true);
    expect(startsWithTypingStroke("ctrl+\\")).toBe(false);
    expect(startsWithTypingStroke("alt+j")).toBe(false);
    expect(startsWithTypingStroke("return")).toBe(false);
    expect(startsWithTypingStroke("escape")).toBe(false);
  });

  test("an escape sequence is exactly two plain letters", () => {
    expect(escapeLetters("k,j")).toBe("kj");
    expect(escapeLetters("k")).toBeNull();
    expect(escapeLetters("k,J")).toBeNull();
    expect(escapeLetters("g,r,x")).toBeNull();
  });

  test("a bad key says why", () => {
    expect(keyProblem("g,r")).toBeNull();
    expect(keyProblem("ctrl+\\")).toBeNull();
    expect(keyProblem("")).toBe("empty key");
    expect(keyProblem("g,")).toContain("empty stroke");
    expect(keyProblem("cmd+k")).toContain("not a modifier");
  });

  test("display runs a sequence's strokes together", () => {
    expect(formatKey("g,r")).toBe("gr");
    expect(formatKey("t,S")).toBe("tS");
    expect(formatKey("F")).toBe("F");
    expect(formatKey("ctrl+\\")).toBe("^\\");
    expect(formatKey("return")).toBe("Enter");
  });
});
