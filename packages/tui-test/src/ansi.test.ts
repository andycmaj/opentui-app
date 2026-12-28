import { describe, expect, test } from "bun:test";
import {
  applySgr,
  DEFAULT_STYLE,
  normalizeColor,
  parseStyledLines,
  styleMatches,
} from "./ansi";
import { Screen } from "./screen";

const ESC = "\x1b";

describe("applySgr", () => {
  test("basic, bright, 256 and truecolor", () => {
    expect(applySgr(DEFAULT_STYLE, "31").fg).toBe(1);
    expect(applySgr(DEFAULT_STYLE, "94").fg).toBe(12);
    expect(applySgr(DEFAULT_STYLE, "48;5;236").bg).toBe(236);
    expect(applySgr(DEFAULT_STYLE, "38;2;250;178;131").fg).toBe("#fab283");
    expect(applySgr(DEFAULT_STYLE, "38:2::250:178:131").fg).toBe("#fab283");
  });

  test("attributes set and clear; 0 and empty reset", () => {
    const on = applySgr(DEFAULT_STYLE, "1;3;4;7;9");
    expect(on).toMatchObject({
      bold: true,
      italic: true,
      underline: true,
      inverse: true,
      strike: true,
    });
    expect(applySgr(on, "22;23;24;27;29")).toEqual(DEFAULT_STYLE);
    expect(applySgr(on, "0")).toEqual(DEFAULT_STYLE);
    expect(applySgr(on, "")).toEqual(DEFAULT_STYLE);
  });

  test("4:n is an underline style, not extra codes", () => {
    const red = applySgr(DEFAULT_STYLE, "31");
    expect(applySgr(red, "4:3")).toEqual({ ...red, underline: true });
    expect(applySgr(red, "4:2")).toEqual({ ...red, underline: true });
    expect(applySgr(red, "4:5")).toEqual({ ...red, underline: true });
    expect(applySgr({ ...red, underline: true }, "4:0")).toEqual(red);
    expect(applySgr(red, "1;4:3;7")).toEqual({
      ...red,
      bold: true,
      underline: true,
      inverse: true,
    });
  });

  test("39 and 49 restore default colors", () => {
    const colored = applySgr(DEFAULT_STYLE, "31;42");
    expect(applySgr(colored, "39;49")).toEqual(DEFAULT_STYLE);
  });
});

describe("parseStyledLines", () => {
  test("style carries from one line to the next, as tmux writes it", () => {
    const [first, second] = parseStyledLines([`${ESC}[1;31mab`, "cd"]);
    expect(first?.map((c) => c.style.fg)).toEqual([1, 1]);
    expect(second?.[0]?.style).toMatchObject({ fg: 1, bold: true });
  });

  test("wide characters advance two columns; non-SGR escapes are skipped", () => {
    const [row] = parseStyledLines([
      `a日${ESC}]8;;https://x${ESC}\\b${ESC}[2Kc`,
    ]);
    expect(row?.map((c) => [c.grapheme, c.col])).toEqual([
      ["a", 0],
      ["日", 1],
      ["b", 3],
      ["c", 4],
    ]);
  });
});

describe("style queries", () => {
  const screen = Screen.fromAnsi(
    [
      `${ESC}[38;2;255;255;255m  ${ESC}[48;2;250;178;131m ▸ Wire up${ESC}[0m  Detail`,
      `   ${ESC}[1;31mERR${ESC}[0m ok`,
    ],
    20,
    3,
  );

  test("text comes from the same capture", () => {
    expect(screen.lines).toEqual(["   ▸ Wire up  Detail", "   ERR ok", ""]);
  });

  test("findStyle returns runs of adjacent matching cells", () => {
    const [run] = screen.findStyle({ bg: "#FAB283" });
    expect(run).toMatchObject({
      top: 0,
      left: 2,
      width: 10,
      text: " ▸ Wire up",
    });
    expect(screen.findStyle({ bold: true, fg: 1 }).map((r) => r.text)).toEqual([
      "ERR",
    ]);
  });

  test("styleAt and styleMatches", () => {
    expect(styleMatches(screen.styleAt(1, 3), { fg: 1, bold: true })).toBe(
      true,
    );
    expect(styleMatches(screen.styleAt(1, 7), { bold: false })).toBe(true);
    expect(screen.styleAt(2, 0)).toEqual(DEFAULT_STYLE);
  });

  test("the style layer lists styled runs per row", () => {
    expect(screen.styleLayer()).toBe(
      [
        "0: 0-1 fg=#ffffff | 2-11 fg=#ffffff bg=#fab283",
        "1: 3-5 fg=1 bold",
      ].join("\n"),
    );
  });

  test("short hex and case normalize", () => {
    expect(normalizeColor("#FFF")).toBe("#ffffff");
    expect(normalizeColor(4)).toBe(4);
  });
});
