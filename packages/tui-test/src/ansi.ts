// Parse `tmux capture-pane -e` output into styled cells.
//
// tmux writes only the SGR changes between cells, and its state carries from
// one line to the next (a line need not start with a reset), so the capture is
// parsed as one stream. Other escapes it may emit, such as OSC 8 hyperlinks,
// carry no style and are skipped.

// A palette index (0-255), "#rrggbb" for truecolor, or "default".
export type Color = number | string;

export interface Style {
  readonly fg: Color;
  readonly bg: Color;
  readonly bold: boolean;
  readonly dim: boolean;
  readonly italic: boolean;
  readonly underline: boolean;
  readonly blink: boolean;
  readonly inverse: boolean;
  readonly hidden: boolean;
  readonly strike: boolean;
}

export interface Cell {
  readonly grapheme: string;
  readonly col: number;
  readonly width: number;
  readonly style: Style;
}

export const DEFAULT_STYLE: Style = {
  fg: "default",
  bg: "default",
  bold: false,
  dim: false,
  italic: false,
  underline: false,
  blink: false,
  inverse: false,
  hidden: false,
  strike: false,
};

const hex = (n: number): string => n.toString(16).padStart(2, "0");

function rgb(r: number, g: number, b: number): Color {
  return `#${hex(r)}${hex(g)}${hex(b)}`;
}

// Extended colors: 38;5;n / 38;2;r;g;b (and the colon forms tmux may use).
function extendedColor(
  params: number[],
  at: number,
): { color: Color; used: number } | undefined {
  const mode = params[at + 1];
  if (mode === 5) {
    const index = params[at + 2];
    return index === undefined ? undefined : { color: index, used: 3 };
  }
  if (mode === 2) {
    const [r, g, b] = [params[at + 2], params[at + 3], params[at + 4]];
    if (r === undefined || g === undefined || b === undefined) return undefined;
    return { color: rgb(r, g, b), used: 5 };
  }
  return undefined;
}

export function applySgr(style: Style, raw: string): Style {
  // "38:2::r:g:b" carries an empty colorspace slot; drop it so both spellings
  // read the same. "4:n" is an underline style (tmux writes curly as 4:3), not
  // two codes: 4:0 turns underline off, any other style turns it on.
  const params = (raw === "" ? "0" : raw)
    .replace(/(^|;)(38|48|58):2::/g, "$1$2:2:")
    .replace(/(^|;)4:(\d+)(?=;|$)/g, (_, lead: string, n: string) =>
      n === "0" ? `${lead}24` : `${lead}4`,
    )
    .split(/[;:]/)
    .map((p) => (p === "" ? 0 : Number(p)));
  let next: { -readonly [K in keyof Style]: Style[K] } = { ...style };
  for (let i = 0; i < params.length; i++) {
    const p = params[i] ?? 0;
    if (p === 0) next = { ...DEFAULT_STYLE };
    else if (p === 1) next.bold = true;
    else if (p === 2) next.dim = true;
    else if (p === 3) next.italic = true;
    else if (p === 4) next.underline = true;
    else if (p === 5 || p === 6) next.blink = true;
    else if (p === 7) next.inverse = true;
    else if (p === 8) next.hidden = true;
    else if (p === 9) next.strike = true;
    else if (p === 21) next.underline = true;
    else if (p === 22) {
      next.bold = false;
      next.dim = false;
    } else if (p === 23) next.italic = false;
    else if (p === 24) next.underline = false;
    else if (p === 25) next.blink = false;
    else if (p === 27) next.inverse = false;
    else if (p === 28) next.hidden = false;
    else if (p === 29) next.strike = false;
    else if (p >= 30 && p <= 37) next.fg = p - 30;
    else if (p === 38 || p === 48 || p === 58) {
      const ext = extendedColor(params, i);
      if (ext === undefined) break;
      if (p === 38) next.fg = ext.color;
      else if (p === 48) next.bg = ext.color;
      i += ext.used - 1;
    } else if (p === 39) next.fg = "default";
    else if (p >= 40 && p <= 47) next.bg = p - 40;
    else if (p === 49) next.bg = "default";
    else if (p >= 90 && p <= 97) next.fg = p - 90 + 8;
    else if (p >= 100 && p <= 107) next.bg = p - 100 + 8;
  }
  return next;
}

const segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });

// CSI ... final byte, OSC ... (BEL | ST), or a lone two-byte escape.
const ESCAPE =
  /\x1b(?:\[([0-9;:?<=>]*)([@-~])|\][^\x07\x1b]*(?:\x07|\x1b\\)|[@-_])/g;

export function parseStyledLines(lines: readonly string[]): Cell[][] {
  let style = DEFAULT_STYLE;
  const out: Cell[][] = [];
  for (const line of lines) {
    const cells: Cell[] = [];
    let col = 0;
    let last = 0;
    const pushText = (text: string): void => {
      for (const { segment } of segmenter.segment(text)) {
        const width = Bun.stringWidth(segment);
        cells.push({ grapheme: segment, col, width, style });
        col += width;
      }
    };
    for (const match of line.matchAll(ESCAPE)) {
      pushText(line.slice(last, match.index));
      last = match.index + match[0].length;
      if (match[2] === "m") style = applySgr(style, match[1] ?? "");
    }
    pushText(line.slice(last));
    out.push(cells);
  }
  return out;
}

export function normalizeColor(color: Color): Color {
  if (typeof color === "number") return color;
  const lower = color.toLowerCase();
  const short = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/.exec(lower);
  return short
    ? `#${short[1]}${short[1]}${short[2]}${short[2]}${short[3]}${short[3]}`
    : lower;
}

export type StyleSpec = Partial<Style>;

const FLAGS = [
  "bold",
  "dim",
  "italic",
  "underline",
  "blink",
  "inverse",
  "hidden",
  "strike",
] as const;

export function styleMatches(style: Style, spec: StyleSpec): boolean {
  if (
    spec.fg !== undefined &&
    normalizeColor(style.fg) !== normalizeColor(spec.fg)
  )
    return false;
  if (
    spec.bg !== undefined &&
    normalizeColor(style.bg) !== normalizeColor(spec.bg)
  )
    return false;
  return FLAGS.every(
    (flag) => spec[flag] === undefined || spec[flag] === style[flag],
  );
}

const colorText = (color: Color): string => String(color);

export function describeStyle(style: Style): string {
  const parts: string[] = [];
  if (style.fg !== "default") parts.push(`fg=${colorText(style.fg)}`);
  if (style.bg !== "default") parts.push(`bg=${colorText(style.bg)}`);
  for (const flag of FLAGS) if (style[flag]) parts.push(flag);
  return parts.length === 0 ? "plain" : parts.join(" ");
}

export function describeSpec(spec: StyleSpec): string {
  const parts: string[] = [];
  if (spec.fg !== undefined) parts.push(`fg=${colorText(spec.fg)}`);
  if (spec.bg !== undefined) parts.push(`bg=${colorText(spec.bg)}`);
  for (const flag of FLAGS) {
    if (spec[flag] === true) parts.push(flag);
    else if (spec[flag] === false) parts.push(`!${flag}`);
  }
  return `{ ${parts.join(" ")} }`;
}
