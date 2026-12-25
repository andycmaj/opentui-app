// What a test did, kept so a failure can be read afterwards: actions and
// assertions with timings, the distinct screens seen along the way, every tmux
// invocation, and the raw pane output as an asciicast.

import type { TmuxInvocationReport } from "libtmux";

export type TraceEvent =
  | {
      readonly kind: "action";
      readonly t: number;
      readonly name: string;
      readonly args: readonly unknown[];
      readonly durationMs: number;
      readonly error?: string;
    }
  | {
      readonly kind: "assert";
      readonly t: number;
      readonly matcher: string;
      readonly target: string;
      readonly expected: string;
      readonly pass: boolean;
      readonly negated: boolean;
      readonly durationMs: number;
      readonly captures: number;
    }
  | {
      readonly kind: "screen";
      readonly t: number;
      readonly lines: readonly string[];
    }
  | {
      readonly kind: "tmux";
      readonly t: number;
      readonly commands: readonly (readonly string[])[];
      readonly durationMs: number;
      readonly queuedMs: number;
      readonly exitCode?: number;
    };

// Distinct screens are cheap to keep; a long test that churns the screen
// should not grow the trace without bound.
const MAX_SCREENS = 500;
const MAX_OUTPUT_BYTES = 8 * 1024 * 1024;

export class Trace {
  // The size the app started at, for the recording's header.
  constructor(
    readonly initialSize: { cols: number; rows: number } = {
      cols: 80,
      rows: 24,
    },
  ) {}

  readonly startedAt = performance.now();
  readonly startedAtEpoch = Date.now();
  readonly events: TraceEvent[] = [];
  // asciicast events: "o" is output, "r" a resize ("COLSxROWS").
  private readonly output: [number, "o" | "r", string][] = [];
  private outputBytes = 0;
  private screens = 0;
  private lastScreen: readonly string[] | undefined;

  now(): number {
    return Math.round((performance.now() - this.startedAt) * 10) / 10;
  }

  action(
    name: string,
    args: readonly unknown[],
    startedAt: number,
    error?: unknown,
  ): void {
    this.events.push({
      kind: "action",
      t: Math.round((startedAt - this.startedAt) * 10) / 10,
      name,
      args,
      durationMs: Math.round((performance.now() - startedAt) * 10) / 10,
      ...(error === undefined
        ? {}
        : {
            error: error instanceof Error ? error.message : Bun.inspect(error),
          }),
    });
  }

  assert(
    event: Omit<Extract<TraceEvent, { kind: "assert" }>, "kind" | "t">,
  ): void {
    this.events.push({ kind: "assert", t: this.now(), ...event });
  }

  screen(lines: readonly string[]): void {
    if (this.lastScreen !== undefined && sameLines(this.lastScreen, lines))
      return;
    this.lastScreen = lines;
    if (this.screens >= MAX_SCREENS) return;
    this.screens++;
    this.events.push({ kind: "screen", t: this.now(), lines });
  }

  tmux(report: TmuxInvocationReport): void {
    this.events.push({
      kind: "tmux",
      t: this.now(),
      commands: report.commands,
      durationMs: Math.round(report.durationMs * 10) / 10,
      queuedMs: Math.round(report.queuedMs * 10) / 10,
      ...(report.exitCode === undefined ? {} : { exitCode: report.exitCode }),
    });
  }

  paneOutput(data: string): void {
    if (this.outputBytes >= MAX_OUTPUT_BYTES) return;
    this.outputBytes += data.length;
    this.output.push([(performance.now() - this.startedAt) / 1000, "o", data]);
  }

  resize(cols: number, rows: number): void {
    this.output.push([
      (performance.now() - this.startedAt) / 1000,
      "r",
      `${cols}x${rows}`,
    ]);
  }

  // asciicast v2: a JSON header line with the starting size, then one
  // [seconds, "o", data] per write and [seconds, "r", "COLSxROWS"] per resize.
  // `asciinema play recording.cast` replays it.
  asciicast(): string {
    const header = JSON.stringify({
      version: 2,
      width: this.initialSize.cols,
      height: this.initialSize.rows,
      timestamp: Math.floor(this.startedAtEpoch / 1000),
      env: { TERM: "tmux-256color" },
    });
    const lines = this.output.map(([t, code, data]) =>
      JSON.stringify([Math.round(t * 1e6) / 1e6, code, data]),
    );
    return [header, ...lines].join("\n") + "\n";
  }
}

function sameLines(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((line, i) => line === b[i]);
}
