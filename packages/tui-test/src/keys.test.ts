import { describe, expect, test } from "bun:test";
import { toTmuxKey, UnknownKeyError } from "./keys";

describe("toTmuxKey", () => {
  test("a single character goes literally, so tmux never reads it as a key name", () => {
    expect(toTmuxKey("j")).toEqual({ keys: "j", literal: true });
    expect(toTmuxKey(";")).toEqual({ keys: ";", literal: true });
    expect(toTmuxKey("+")).toEqual({ keys: "+", literal: true });
    expect(toTmuxKey("é")).toEqual({ keys: "é", literal: true });
  });

  test("Playwright names map to tmux names", () => {
    expect(toTmuxKey("Enter")).toEqual({ keys: "Enter", literal: false });
    expect(toTmuxKey("Escape")).toEqual({ keys: "Escape", literal: false });
    expect(toTmuxKey("ArrowDown")).toEqual({ keys: "Down", literal: false });
    expect(toTmuxKey("Backspace")).toEqual({ keys: "BSpace", literal: false });
    expect(toTmuxKey("PageUp")).toEqual({ keys: "PPage", literal: false });
    expect(toTmuxKey("F5")).toEqual({ keys: "F5", literal: false });
  });

  test("chords", () => {
    expect(toTmuxKey("Control+c")).toEqual({ keys: "C-c", literal: false });
    expect(toTmuxKey("Ctrl+Alt+x")).toEqual({ keys: "C-M-x", literal: false });
    expect(toTmuxKey("Alt+Enter")).toEqual({ keys: "M-Enter", literal: false });
    expect(toTmuxKey("Control++")).toEqual({ keys: "C-+", literal: false });
  });

  test("Shift spells what a terminal sends", () => {
    expect(toTmuxKey("Shift+Tab")).toEqual({ keys: "BTab", literal: false });
    expect(toTmuxKey("Shift+g")).toEqual({ keys: "G", literal: true });
    expect(toTmuxKey("Control+Shift+p")).toEqual({
      keys: "C-P",
      literal: false,
    });
    expect(toTmuxKey("Shift+ArrowUp")).toEqual({
      keys: "S-Up",
      literal: false,
    });
  });

  test("unknown names fail loudly instead of typing the name", () => {
    expect(() => toTmuxKey("Entr")).toThrow(UnknownKeyError);
    expect(() => toTmuxKey("Hyper+x")).toThrow(UnknownKeyError);
    expect(() => toTmuxKey("Control+Foo")).toThrow(UnknownKeyError);
  });

  test("Shift on a digit or punctuation is refused, not dropped", () => {
    expect(() => toTmuxKey("Shift+1")).toThrow(/letters only/);
    expect(() => toTmuxKey("Shift+/")).toThrow(UnknownKeyError);
    expect(() => toTmuxKey("Control+Shift+1")).toThrow(UnknownKeyError);
  });
});
