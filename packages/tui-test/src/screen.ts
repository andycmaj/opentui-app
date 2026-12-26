// An immutable read of the pane: what a person would see, as text.
//
// Coordinates are terminal cells, not string indexes. A wide character (CJK,
// most emoji) takes two cells and one or two UTF-16 code units, so slicing a
// line by column has to walk graphemes and measure each one.

import {
  DEFAULT_STYLE,
  describeStyle,
  parseStyledLines,
  styleMatches,
  type Cell as StyledCell,
  type Style,
  type StyleSpec,
} from "./ansi";
// A cycle with locator.ts, which is safe: each side uses the other only
// inside functions, never while the module loads.
import { Locator, type RegionSpec } from "./locator";

export interface Rect {
  readonly top: number;
  readonly left: number;
  readonly width: number;
  readonly height: number;
}

export interface TextMatch extends Rect {
  readonly text: string;
}

export type TextPattern = string | RegExp;

const segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });

interface Cell {
  readonly grapheme: string;
  readonly col: number;
  readonly width: number;
}

function cellsOf(line: string): Cell[] {
  const cells: Cell[] = [];
  let col = 0;
  for (const { segment } of segmenter.segment(line)) {
    const width = Bun.stringWidth(segment);
    cells.push({ grapheme: segment, col, width });
    col += width;
  }
  return cells;
}

export function columnWidth(text: string): number {
  return Bun.stringWidth(text);
}

// Keep the graphemes that fit wholly inside [start, end). A wide character
// cut by the edge is dropped rather than half-shown.
export function sliceColumns(line: string, start: number, end: number): string {
  let out = "";
  for (const cell of cellsOf(line)) {
    if (cell.col >= start && cell.col + Math.max(cell.width, 1) <= end)
      out += cell.grapheme;
    else if (cell.col >= end) break;
  }
  return out;
}

function globalPattern(pattern: RegExp): RegExp {
  return pattern.global
    ? new RegExp(pattern.source, pattern.flags)
    : new RegExp(pattern.source, `${pattern.flags}g`);
}

export function describePattern(pattern: TextPattern): string {
  return typeof pattern === "string"
    ? JSON.stringify(pattern)
    : String(pattern);
}

export function matchesPattern(text: string, pattern: TextPattern): boolean {
  if (typeof pattern === "string") return text.includes(pattern);
  return new RegExp(pattern.source, pattern.flags.replace("g", "")).test(text);
}

export interface StyleRun extends TextMatch {
  readonly style: Style;
}

export class Screen {
  readonly lines: readonly string[];
  // Present when the screen was read with its escapes (`Screen.fromAnsi`).
  readonly cells: readonly (readonly StyledCell[])[] | undefined;
  private readonly raw: readonly string[] | undefined;

  constructor(
    lines: readonly string[],
    readonly cols: number,
    readonly rows: number,
    readonly takenAt: number = performance.now(),
    styled?: {
      readonly cells: readonly (readonly StyledCell[])[];
      readonly raw: readonly string[];
    },
  ) {
    // tmux trims trailing blanks and may return fewer rows than the pane has;
    // normalize so row indexes always mean screen rows.
    const normalized = lines.slice(0, rows).map((line) => line.trimEnd());
    while (normalized.length < rows) normalized.push("");
    this.lines = normalized;
    this.cells = styled?.cells.slice(0, rows);
    this.raw = styled?.raw;
  }

  // One `capture-pane -e` gives both the text and its styles.
  static fromAnsi(
    ansiLines: readonly string[],
    cols: number,
    rows: number,
    takenAt: number = performance.now(),
  ): Screen {
    const cells = parseStyledLines(ansiLines);
    const lines = cells.map((row) => row.map((c) => c.grapheme).join(""));
    return new Screen(lines, cols, rows, takenAt, { cells, raw: ansiLines });
  }

  get hasStyles(): boolean {
    return this.cells !== undefined;
  }

  private requireCells(): readonly (readonly StyledCell[])[] {
    if (this.cells === undefined) {
      throw new Error(
        "this screen was read without styles; use Screen.fromAnsi",
      );
    }
    return this.cells;
  }

  styleAt(row: number, col: number): Style {
    const cell = this.requireCells()[row]?.find(
      (c) => col >= c.col && col < c.col + Math.max(c.width, 1),
    );
    return cell?.style ?? DEFAULT_STYLE;
  }

  // Cells wholly inside `rect`, row by row.
  cellsIn(rect: Rect): StyledCell[][] {
    const rows = this.requireCells();
    const out: StyledCell[][] = [];
    for (let row = rect.top; row < rect.top + rect.height; row++) {
      out.push(
        (rows[row] ?? []).filter(
          (c) =>
            c.col >= rect.left &&
            c.col + Math.max(c.width, 1) <= rect.left + rect.width,
        ),
      );
    }
    return out;
  }

  // Maximal runs of adjacent cells, one row at a time, whose style matches.
  findStyle(spec: StyleSpec, rect: Rect = this.full): StyleRun[] {
    const runs: StyleRun[] = [];
    this.cellsIn(rect).forEach((cells, i) => {
      const row = rect.top + i;
      let current: StyledCell[] = [];
      const flush = (): void => {
        const first = current[0];
        const last = current.at(-1);
        if (first && last) {
          runs.push({
            top: row,
            left: first.col,
            width: last.col + Math.max(last.width, 1) - first.col,
            height: 1,
            text: current.map((c) => c.grapheme).join(""),
            style: first.style,
          });
        }
        current = [];
      };
      for (const cell of cells) {
        const prev = current.at(-1);
        const adjacent =
          prev === undefined || prev.col + Math.max(prev.width, 1) === cell.col;
        if (styleMatches(cell.style, spec) && adjacent) current.push(cell);
        else {
          flush();
          if (styleMatches(cell.style, spec)) current.push(cell);
        }
      }
      flush();
    });
    return runs;
  }

  // Each row's runs of non-plain style, for snapshots that should catch a
  // lost highlight as well as changed text. Rows with no styling are left out.
  styleLayer(rect: Rect = this.full): string {
    const out: string[] = [];
    this.cellsIn(rect).forEach((cells, i) => {
      const runs: string[] = [];
      let start: StyledCell | undefined;
      let end: StyledCell | undefined;
      let label = "";
      const flush = (): void => {
        if (start && end && label !== "plain") {
          const from = start.col - rect.left;
          const to = end.col + Math.max(end.width, 1) - 1 - rect.left;
          runs.push(`${from}-${to} ${label}`);
        }
      };
      for (const cell of cells) {
        const next = describeStyle(cell.style);
        if (next !== label || start === undefined) {
          flush();
          start = cell;
          label = next;
        }
        end = cell;
      }
      flush();
      if (runs.length > 0) out.push(`${rect.top + i}: ${runs.join(" | ")}`);
    });
    return out.join("\n");
  }

  // Queries over this one capture. Matchers on them check once and do not
  // wait: use them for what must already be true, such as a screen captured
  // after a wait, or a screen kept to compare with a later one.
  async screen(): Promise<Screen> {
    return this;
  }

  locator(): Locator {
    return Locator.root(this);
  }

  getByText(pattern: TextPattern): Locator {
    return this.locator().getByText(pattern);
  }

  getByStyle(spec: StyleSpec): Locator {
    return this.locator().getByStyle(spec);
  }

  region(spec: RegionSpec): Locator {
    return this.locator().region(spec);
  }

  row(index: number): Locator {
    return this.locator().row(index);
  }

  get full(): Rect {
    return { top: 0, left: 0, width: this.cols, height: this.rows };
  }

  // Clamp a rect to the screen, resolving negative `top` from the bottom.
  clamp(rect: Partial<Rect>): Rect {
    const rawTop = rect.top ?? 0;
    const top = Math.max(
      0,
      Math.min(this.rows, rawTop < 0 ? this.rows + rawTop : rawTop),
    );
    const left = Math.max(0, Math.min(this.cols, rect.left ?? 0));
    const height = Math.max(
      0,
      Math.min(this.rows - top, rect.height ?? this.rows - top),
    );
    const width = Math.max(
      0,
      Math.min(this.cols - left, rect.width ?? this.cols - left),
    );
    return { top, left, width, height };
  }

  rowText(row: number, left = 0, width = this.cols): string {
    const line = this.lines[row] ?? "";
    return sliceColumns(line, left, left + width).trimEnd();
  }

  text(rect: Rect = this.full): string {
    const out: string[] = [];
    for (let row = rect.top; row < rect.top + rect.height; row++) {
      out.push(this.rowText(row, rect.left, rect.width));
    }
    return out.join("\n");
  }

  // Every occurrence of `pattern` inside `rect`, matched one row at a time.
  findText(pattern: TextPattern, rect: Rect = this.full): TextMatch[] {
    const found: TextMatch[] = [];
    for (let row = rect.top; row < rect.top + rect.height; row++) {
      const segment = this.rowText(row, rect.left, rect.width);
      for (const { index, text } of occurrences(segment, pattern)) {
        found.push({
          top: row,
          left: rect.left + columnWidth(segment.slice(0, index)),
          width: columnWidth(text),
          height: 1,
          text,
        });
      }
    }
    return found;
  }

  equals(other: Screen): boolean {
    const same = (a: readonly string[], b: readonly string[]): boolean =>
      a.length === b.length && a.every((line, i) => line === b[i]);
    if (this.cols !== other.cols || this.rows !== other.rows) return false;
    if (this.raw !== undefined && other.raw !== undefined)
      return same(this.raw, other.raw);
    return same(this.lines, other.lines);
  }

  // The screen framed with row numbers and a column ruler, for error messages
  // and failure artifacts.
  render(): string {
    const gutter = String(this.rows - 1).length;
    const pad = " ".repeat(gutter);
    let tens = "";
    let ones = "";
    for (let col = 0; col < this.cols; col++) {
      tens += col % 10 === 0 ? String(Math.floor(col / 10) % 10) : " ";
      ones += String(col % 10);
    }
    const body = this.lines.map(
      (line, row) => `${String(row).padStart(gutter)} │${line}`,
    );
    return [
      `${pad}  ${tens}`,
      `${pad}  ${ones}`,
      `${pad} ┌${"─".repeat(this.cols)}`,
      ...body,
    ].join("\n");
  }
}

function occurrences(
  text: string,
  pattern: TextPattern,
): { index: number; text: string }[] {
  if (typeof pattern === "string") {
    if (pattern === "") return [];
    const out: { index: number; text: string }[] = [];
    let at = text.indexOf(pattern);
    while (at !== -1) {
      out.push({ index: at, text: pattern });
      at = text.indexOf(pattern, at + pattern.length);
    }
    return out;
  }
  return [...text.matchAll(globalPattern(pattern))]
    .filter((m) => m[0] !== "")
    .map((m) => ({ index: m.index, text: m[0] }));
}
