// What a test did, kept so a failure can be read afterwards: actions and
// assertions with timings, the distinct screens seen along the way, every tmux
// invocation, and the raw pane output as an asciicast.

import type { TmuxInvocationReport } from "libtmux";
import { type CastOutput, type CastResize, toAsciicast } from "./cast";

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
  private readonly output: (CastOutput | CastResize)[] = [];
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
      { cols, rows },
    ]);
  }

  // asciicast v2, with the test's inputs in a row below the app's screen.
  // `asciinema play recording.cast` replays it.
  asciicast(): string {
    return toAsciicast({
      size: this.initialSize,
      startedAtEpoch: this.startedAtEpoch,
      output: this.output,
      events: this.events,
    });
  }
}

function sameLines(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((line, i) => line === b[i]);
}
