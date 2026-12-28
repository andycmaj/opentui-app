import { describe, expect, test } from "bun:test";
import { caption, inputsOf, toAsciicast, type CastSource } from "./cast";
import { Trace, type TraceEvent } from "./trace";

function action(
  t: number,
  name: string,
  args: readonly unknown[],
  error?: string,
): TraceEvent {
  return {
    kind: "action",
    t,
    name,
    args,
    durationMs: 1,
    ...(error === undefined ? {} : { error }),
  };
}

type Line = [number, string, string];

function cast(source: Partial<CastSource>): Line[] {
  const text = toAsciicast({
    size: { cols: 60, rows: 5 },
    startedAtEpoch: 0,
    output: [],
    events: [],
    ...source,
  });
  return text
    .trim()
    .split("\n")
    .slice(1)
    .map((line) => JSON.parse(line) as Line);
}

const markers = (lines: Line[]) => lines.filter(([, code]) => code === "m");
const drawn = (lines: Line[], text: string) =>
  lines.findIndex(([, code, data]) => code === "o" && data.includes(text));

describe("inputs in the recording", () => {
  test("a press, a type and a paste reach the cast in order, before what they caused", () => {
    const lines = cast({
      output: [
        [0.05, "o", "ready"],
        [0.15, "o", "after press"],
        [0.25, "o", "after type"],
        [0.35, "o", "after paste"],
      ],
      events: [
        action(100, "press", ["j"]),
        action(200, "type", ["cyc"]),
        action(300, "paste", ["two\nlines"]),
      ],
    });
    expect(markers(lines)).toEqual([
      [0.1, "m", "press j"],
      [0.2, "m", 'type "cyc"'],
      [0.3, "m", 'paste "two\\nlines"'],
    ]);
    const order = [
      drawn(lines, "ready"),
      drawn(lines, "[0;7m press j "),
      drawn(lines, "after press"),
      drawn(lines, '[0;7m type "cyc" '),
      drawn(lines, "after type"),
      drawn(lines, '[0;7m paste "two\\nlines" '),
      drawn(lines, "after paste"),
    ];
    expect(order).not.toContain(-1);
    // Paused at a marker, a player already shows that input.
    const first = lines.findIndex(([, code]) => code === "m");
    expect(lines[first - 1]?.[2]).toContain("press j");
    expect(order).toEqual(order.toSorted((a, b) => a - b));
    const times = lines.map(([t]) => t);
    expect(times).toEqual(times.toSorted((a, b) => a - b));
  });

  test("Trace puts its own actions and output in the cast", () => {
    const trace = new Trace({ cols: 40, rows: 6 });
    trace.action("press", ["Enter"], performance.now());
    trace.action("resize", [{ cols: 1, rows: 1 }], performance.now());
    trace.paneOutput("hello");
    const [header, ...rest] = trace.asciicast().trim().split("\n");
    expect(JSON.parse(header ?? "")).toMatchObject({ width: 40, height: 7 });
    const lines = rest.map((line) => JSON.parse(line) as Line);
    expect(markers(lines).map(([, , label]) => label)).toEqual(["press Enter"]);
    expect(drawn(lines, "hello")).toBeGreaterThan(-1);
  });

  test("long text is cut, control characters are spelled out", () => {
    const [long, escape, space, times, failed] = inputsOf([
      action(0, "paste", ["x".repeat(5_000)]),
      action(1, "type", ["\x1b[2J\x9b"]),
      action(2, "press", [" "]),
      action(3, "press", ["ArrowDown", { times: 3 }]),
      action(4, "press", ["q"], "no pane"),
    ]);
    expect(long?.text).toBe(`"${"x".repeat(39)}…"`);
    expect(escape?.text).toBe('"\\u001b[2J\\u009b"');
    expect(space?.text).toBe("Space");
    expect(times?.text).toBe("ArrowDown ×3");
    expect(failed?.text).toBe("q (failed)");
  });

  test("the caption keeps earlier inputs that fit and never fills the row", () => {
    const inputs = inputsOf([
      action(0, "press", ["a"]),
      action(1, "press", ["b"]),
      action(2, "type", ["日本語日本語"]),
    ]);
    for (const cols of [1, 2, 3, 4, 10, 20, 28, 80]) {
      const width = Bun.stringWidth(Bun.stripANSI(caption(inputs, cols)));
      expect(width).toBeLessThanOrEqual(Math.max(2, cols - 1));
    }
    expect(Bun.stripANSI(caption(inputs, 80))).toBe(
      'press a  press b   type "日本語日本語" ',
    );
    expect(Bun.stripANSI(caption(inputs, 32))).toBe(
      'press b   type "日本語日本語" ',
    );
  });
});

describe("the app's own output", () => {
  const press = action(100, "press", ["j"]);

  test("a caption waits for the end of an escape sequence", () => {
    for (const [head, rest] of [
      ["\x1b", "[31mred"],
      ["\x1b[38;2;1", ";2;3mred"],
      ["\x1b]0;ti", "tle\x07red"],
      ["\x1b]0;title\x1b", "\\red"],
      ["\x1b(", "Bred"],
    ] as const) {
      const lines = cast({
        output: [
          [0.05, "o", head],
          [0.15, "o", rest],
        ],
        events: [press],
      });
      const start = lines.findIndex(([, , data]) => data === head);
      const [, next, drawnAfter, marker] = lines.slice(start);
      expect(next?.[2]).toBe(rest);
      expect(drawnAfter?.[2]).toContain("press j");
      expect(marker).toEqual([0.15, "m", "press j"]);
    }
  });

  test("a key is still marked if the output ends inside an escape sequence", () => {
    const lines = cast({ output: [[0.05, "o", "\x1b["]], events: [press] });
    expect(markers(lines)).toEqual([[0.1, "m", "press j"]]);
  });

  test("the caption row comes back after the app takes or erases the screen", () => {
    const region = "\x1b7\x1b[?6l\x1b[1;5r\x1b8";
    for (const [sequence, takesRows] of [
      ["\x1b[?1049h", true],
      ["\x1b[?25l\x1b[?1049;2004h", true],
      ["\x1b[r", true],
      ["\x1bc", true],
      ["\x1b[2J", false],
    ] as const) {
      // Split inside the sequence, as tmux does.
      const lines = cast({
        output: [
          [0.2, "o", sequence.slice(0, -1)],
          [0.3, "o", `${sequence.slice(-1)}rest`],
        ],
        events: [press],
      });
      const after = lines.slice(
        lines.findIndex(([t]) => t === 0.3),
        -1,
      );
      expect(after.at(-1)?.[2]).toContain("press j");
      expect(after.some(([, , data]) => data === region)).toBe(takesRows);
      const app = lines
        .filter(([t, , d]) => t >= 0.2 && !d.startsWith("\x1b7"))
        .map(([, , d]) => d)
        .join("");
      expect(app).toBe(`${sequence}rest`);
    }
  });

  test("a resize moves the caption row and keeps it one below the app", () => {
    const lines = cast({
      output: [[0.2, "r", { cols: 30, rows: 8 }]],
      events: [press],
    });
    const at = lines.findIndex(([, code]) => code === "r");
    expect(lines[at]).toEqual([0.2, "r", "30x9"]);
    expect(lines[at - 1]?.[2]).toContain("\x1b[6;1H");
    expect(lines[at + 1]?.[2]).toContain("\x1b[1;8r");
    expect(lines[at + 1]?.[2]).toContain("\x1b[9;1H");
  });
});
