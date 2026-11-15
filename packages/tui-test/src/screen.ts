// An immutable read of the pane: what a person would see, as text.
//
// Coordinates are terminal cells, not string indexes. A wide character (CJK,
// most emoji) takes two cells and one or two UTF-16 code units, so slicing a
// line by column has to walk graphemes and measure each one.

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

export class Screen {
  readonly lines: readonly string[];

  constructor(
    lines: readonly string[],
    readonly cols: number,
    readonly rows: number,
    readonly takenAt: number = performance.now(),
  ) {
    // tmux trims trailing blanks and may return fewer rows than the pane has;
    // normalize so row indexes always mean screen rows.
    const normalized = lines.slice(0, rows).map((line) => line.trimEnd());
    while (normalized.length < rows) normalized.push("");
    this.lines = normalized;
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
    return (
      this.cols === other.cols &&
      this.rows === other.rows &&
      this.lines.every((line, i) => line === other.lines[i])
    );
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
