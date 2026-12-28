// The recording: what the app printed, plus the keys the test pressed.
//
// asciicast has an "i" (input) and an "m" (marker) event, but neither
// `asciinema play` nor agg draws them. So each input is written twice: as a
// marker, which `asciinema play --pause-on-markers` stops at, and as text in
// a caption row below the app's screen.
//
// The app's bytes go in as they came. Everything here is added between them,
// and only where the app is not in the middle of an escape sequence: tmux
// reports output in arbitrary pieces, and more than half of an OpenTUI app's
// pieces end inside one.

import type { TraceEvent } from "./trace";

export type CastOutput = readonly [seconds: number, code: "o", data: string];
export type CastResize = readonly [
  seconds: number,
  code: "r",
  size: { readonly cols: number; readonly rows: number },
];
type CastLine = readonly [seconds: number, code: string, data: string];

export interface CastSource {
  readonly size: { readonly cols: number; readonly rows: number };
  readonly startedAtEpoch: number;
  readonly output: readonly (CastOutput | CastResize)[];
  readonly events: readonly TraceEvent[];
}

export interface CastInput {
  readonly seconds: number;
  // "press", "type" or "paste".
  readonly name: string;
  // What was sent, short and safe to print: a key name, or quoted text.
  readonly text: string;
}

const MAX_TEXT = 40;
const INPUTS: ReadonlySet<string> = new Set(["press", "type", "paste"]);

const ESC = "\x1b";
// An escape sequence the text ends inside of: a bare ESC, an unfinished CSI,
// an unterminated string (OSC, DCS, APC, PM, SOS), or a charset selection.
const UNFINISHED =
  // oxlint-disable-next-line no-control-regex
  /\x1b(?:\[[0-?]*[ -/]*|[\]P_^X][^\x07\x1b]*\x1b?|[ -/]+)?$/;
// Sequences that give the app the whole height, caption row included: a
// scroll region reset, a full or soft reset, a switch of screen.
const TAKES_ALL_ROWS =
  // oxlint-disable-next-line no-control-regex
  /\x1b(?:\[(?:[01]?;?0?)r|c|\[!p|\[\?(?:\d+;)*(?:47|1047|1049)(?:;\d+)*[hl])/g;
// oxlint-disable-next-line no-control-regex
const ERASES = /\x1b\[[0-3]?J/;

// By visible character, so that a cut never leaves half an emoji.
const segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });

function characters(text: string): string[] {
  return Array.from(segmenter.segment(text), (part) => part.segment);
}

function round(seconds: number): number {
  return Math.round(seconds * 1e6) / 1e6;
}

function clip(text: string, max: number): string {
  const chars = characters(text);
  return chars.length > max ? `${chars.slice(0, max - 1).join("")}…` : text;
}

// Quoted, with control characters spelled out: pasted text must not be able
// to drive the terminal that replays the recording.
function quote(text: string): string {
  return JSON.stringify(clip(text, MAX_TEXT)).replace(
    // oxlint-disable-next-line no-control-regex
    /[\x7f-\x9f]/g,
    (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`,
  );
}

function timesOf(options: unknown): number {
  return typeof options === "object" &&
    options !== null &&
    "times" in options &&
    typeof options.times === "number"
    ? options.times
    : 1;
}

export function inputsOf(events: readonly TraceEvent[]): CastInput[] {
  const inputs: CastInput[] = [];
  for (const event of events) {
    if (event.kind !== "action" || !INPUTS.has(event.name)) continue;
    const [what, options] = event.args;
    const value = String(what);
    let text = quote(value);
    if (event.name === "press") {
      const times = timesOf(options);
      const key = value === " " ? "Space" : value;
      text = times === 1 ? key : `${key} ×${times}`;
    }
    if (event.error !== undefined) text += " (failed)";
    inputs.push({ seconds: event.t / 1000, name: event.name, text });
  }
  return inputs.sort((a, b) => a.seconds - b.seconds);
}

function label(input: CastInput): string {
  return `${input.name} ${input.text}`;
}

// The latest input highlighted, with the ones before it for as far as they
// fit: a test presses keys faster than a person can read them one by one.
export function caption(inputs: readonly CastInput[], cols: number): string {
  const latest = inputs.at(-1);
  if (latest === undefined) return "";
  let text = label(latest);
  // Room for a space on each side, and a free last column so that the row
  // can never wrap.
  const room = Math.max(0, cols - 3);
  while (Bun.stringWidth(text) > room)
    text = characters(text).slice(0, -2).join("") + (room > 0 ? "…" : "");
  let left = room - Bun.stringWidth(text);
  let earlier = "";
  for (let i = inputs.length - 2; i >= 0; i--) {
    const input = inputs[i];
    if (input === undefined) break;
    const part = `${label(input)}  `;
    left -= Bun.stringWidth(part);
    if (left < 0) break;
    earlier = part + earlier;
  }
  return `${ESC}[2m${earlier}${ESC}[0;7m ${text} ${ESC}[0m`;
}

// Draw without moving the app's cursor or changing its colors, and address
// the row from the top of the screen even if the app uses origin mode.
function aside(sequence: string): string {
  return `${ESC}7${ESC}[?6l${sequence}${ESC}8`;
}

function writeRow(row: number, text: string): string {
  return aside(`${ESC}[${row};1H${ESC}[0m${ESC}(B${ESC}[2K${text}`);
}

class CastWriter {
  readonly lines: CastLine[] = [];
  private cols: number;
  private rows: number;
  private readonly shown: CastInput[] = [];
  // The unfinished escape sequence the output so far ends in.
  private tail = "";
  private captionDue = false;
  private markersDue: string[] = [];
  private regionDue = false;

  constructor(size: { readonly cols: number; readonly rows: number }) {
    this.cols = size.cols;
    this.rows = size.rows;
    // Start clean: a player starts wherever the viewer's cursor was, and the
    // caption row has a fixed place.
    this.lines.push([0, "o", `${ESC}[2J${this.region()}`]);
  }

  // Keeps the app's scrolling out of the caption row. Also homes the cursor.
  private region(): string {
    return `${ESC}[1;${this.rows}r`;
  }

  private flush(seconds: number): void {
    if (this.tail !== "") return;
    let data = "";
    if (this.regionDue) data += aside(this.region());
    if (this.captionDue && this.shown.length > 0)
      data += writeRow(this.rows + 1, caption(this.shown, this.cols));
    this.regionDue = false;
    this.captionDue = false;
    if (data !== "") this.lines.push([seconds, "o", data]);
    this.flushMarkers(seconds);
  }

  // After the caption, so that a player paused at a marker shows its input.
  private flushMarkers(seconds: number): void {
    for (const text of this.markersDue) this.lines.push([seconds, "m", text]);
    this.markersDue = [];
  }

  output(seconds: number, data: string): void {
    const text = this.tail + data;
    let written = 0;
    for (const match of text.matchAll(TAKES_ALL_ROWS)) {
      // Take the row back at once: the rest of this write can scroll.
      const end = match.index + match[0].length - this.tail.length;
      this.lines.push([seconds, "o", data.slice(written, end)]);
      this.lines.push([seconds, "o", aside(this.region())]);
      written = end;
      this.captionDue = true;
    }
    if (written < data.length)
      this.lines.push([seconds, "o", data.slice(written)]);
    if (ERASES.test(text)) this.captionDue = true;
    this.tail = UNFINISHED.exec(text)?.[0] ?? "";
    this.flush(seconds);
  }

  input(input: CastInput): void {
    this.shown.push(input);
    this.captionDue = true;
    this.markersDue.push(label(input));
    this.flush(input.seconds);
  }

  resize(seconds: number, cols: number, rows: number): void {
    // On a taller screen the old caption row belongs to the app.
    if (this.tail === "")
      this.lines.push([seconds, "o", writeRow(this.rows + 1, "")]);
    this.cols = cols;
    this.rows = rows;
    this.lines.push([seconds, "r", `${cols}x${rows + 1}`]);
    this.regionDue = true;
    this.captionDue = true;
    this.flush(seconds);
  }

  // Gives the viewer's terminal its full scroll region back.
  end(seconds: number): void {
    this.flushMarkers(seconds);
    this.lines.push([seconds, "o", aside(`${ESC}[r`)]);
  }
}

export function toAsciicast(source: CastSource): string {
  const { size, output, events } = source;
  const writer = new CastWriter(size);
  const inputs = inputsOf(events);
  let last = 0;
  let next = 0;
  // An input goes before output of the same moment: it is the cause.
  const inputsUntil = (seconds: number): void => {
    for (let input = inputs[next]; input !== undefined; input = inputs[next]) {
      if (input.seconds > seconds) return;
      writer.input(input);
      last = input.seconds;
      next++;
    }
  };
  for (const event of output) {
    inputsUntil(event[0]);
    if (event[1] === "o") writer.output(event[0], event[2]);
    else writer.resize(event[0], event[2].cols, event[2].rows);
    last = event[0];
  }
  inputsUntil(Infinity);
  writer.end(last);

  const header = {
    version: 2,
    width: size.cols,
    height: size.rows + 1,
    timestamp: Math.floor(source.startedAtEpoch / 1000),
    env: { TERM: "tmux-256color" },
  };
  return (
    [
      JSON.stringify(header),
      ...writer.lines.map(([t, code, data]) =>
        JSON.stringify([round(t), code, data]),
      ),
    ].join("\n") + "\n"
  );
}
