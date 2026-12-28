// The handle a test drives: keys in, screens out, and the waiting in between.
//
// Waiting never sleeps for a fixed time. A control-mode connection reports
// every write the app makes to the pane; each one marks the screen dirty, and
// a waiter re-captures (at most once per frame) and re-checks. A slow poll
// covers anything the event stream misses.

import type { Pane, Server, Window } from "libtmux";
import type { StyleSpec } from "./ansi";
import { toTmuxKey } from "./keys";
import { Locator, type RegionSpec } from "./locator";
import { Screen, type TextPattern } from "./screen";
import type { Trace } from "./trace";

export interface Size {
  readonly cols: number;
  readonly rows: number;
}

export interface WaitOptions {
  // How long to keep re-checking, in ms. Default: the suite's `within`.
  readonly within?: number;
}

export interface WaitResult<T> {
  readonly value: T | undefined;
  readonly screen: Screen;
  readonly timedOut: boolean;
  readonly captures: number;
}

export interface PollResult<S, T> {
  readonly value: T | undefined;
  readonly state: S;
  readonly timedOut: boolean;
  readonly captures: number;
}

export interface Cursor {
  readonly row: number;
  readonly col: number;
  readonly visible: boolean;
}

export interface TypeOptions {
  // Pause between characters, for apps that debounce input.
  readonly delayMs?: number;
}

export interface PressOptions {
  readonly times?: number;
}

export interface ExitStatus {
  readonly exitCode: number | null;
  readonly signalCode: string | null;
}

const MIN_CAPTURE_INTERVAL_MS = 16;
const FALLBACK_POLL_MS = 250;

export class Terminal {
  // Bumped on every pane write the event stream reports.
  private version = 0;
  private lastOutputAt = performance.now();
  // When the test last sent input. Quiet counts from the later of the two,
  // so a screen read right after a key press is not the one before it.
  private lastInputAt = 0;
  private wakers: (() => void)[] = [];
  private lastReadAt = 0;
  private _size: Size;
  private readonly root: Locator;

  constructor(
    readonly server: Server,
    readonly window: Window,
    readonly pane: Pane,
    size: Size,
    readonly trace: Trace,
    readonly defaultWithin: number,
    private readonly slowMo: number = 0,
  ) {
    this._size = size;
    this.root = Locator.root(this);
  }

  get size(): Size {
    return this._size;
  }

  // Called by the event pump for each write the app makes to this pane.
  notifyOutput(data: string): void {
    this.version++;
    this.lastOutputAt = performance.now();
    this.trace.paneOutput(data);
    const wakers = this.wakers;
    this.wakers = [];
    for (const wake of wakers) wake();
  }

  private changedSince(seen: number, ms: number): Promise<void> {
    if (this.version !== seen) return Promise.resolve();
    return new Promise((resolve) => {
      const timer = setTimeout(done, ms);
      function done(): void {
        clearTimeout(timer);
        resolve();
      }
      this.wakers.push(done);
    });
  }

  // ---- reading -----------------------------------------------------------

  // One capture with escapes gives the text and its styles together.
  async screen(): Promise<Screen> {
    const lines = await this.pane.capture({ escapeSequences: true });
    const screen = Screen.fromAnsi(
      lines,
      this._size.cols,
      this._size.rows,
      performance.now(),
    );
    this.trace.screen(screen.lines);
    return screen;
  }

  // Where the app left the terminal cursor, and whether it is shown.
  async cursor(): Promise<Cursor> {
    const [line = ""] = await this.pane.displayMessage(
      "#{cursor_x} #{cursor_y} #{cursor_flag}",
    );
    const [col = 0, row = 0, flag = 0] = line.split(" ").map(Number);
    return { row, col, visible: flag === 1 };
  }

  // The screen with its SGR escapes, for failure artifacts: `cat` shows the
  // colors a person saw.
  async ansi(): Promise<string> {
    const lines = await this.pane.capture({ escapeSequences: true });
    return lines.join("\n");
  }

  async waitFor<T>(
    evaluate: (screen: Screen) => T | undefined,
    options: WaitOptions = {},
  ): Promise<WaitResult<T>> {
    const result = await this.poll(() => this.screen(), evaluate, options);
    return { ...result, screen: result.state };
  }

  // Read some state of the pane until `evaluate` accepts it, waking on each
  // write the app makes instead of on a timer.
  async poll<S, T>(
    read: () => Promise<S>,
    evaluate: (state: S) => T | undefined,
    options: WaitOptions = {},
  ): Promise<PollResult<S, T>> {
    const within = options.within ?? this.defaultWithin;
    const deadline = performance.now() + within;
    let captures = 0;
    for (;;) {
      const sinceLast = performance.now() - this.lastReadAt;
      if (sinceLast < MIN_CAPTURE_INTERVAL_MS)
        await Bun.sleep(MIN_CAPTURE_INTERVAL_MS - sinceLast);
      const seen = this.version;
      const state = await read();
      this.lastReadAt = performance.now();
      captures++;
      const value = evaluate(state);
      if (value !== undefined)
        return { value, state, timedOut: false, captures };
      const remaining = deadline - performance.now();
      if (remaining <= 0)
        return { value: undefined, state, timedOut: true, captures };
      await this.changedSince(seen, Math.min(FALLBACK_POLL_MS, remaining));
    }
  }

  // Resolves once the app has written nothing for `quietMs`, counted from its
  // last write or the test's last input, whichever is later.
  async waitForIdle(
    options: { quietMs?: number; within?: number } = {},
  ): Promise<void> {
    const quietMs = options.quietMs ?? 50;
    const deadline = performance.now() + (options.within ?? this.defaultWithin);
    for (;;) {
      const quietFor =
        performance.now() - Math.max(this.lastOutputAt, this.lastInputAt);
      if (quietFor >= quietMs) return;
      if (performance.now() >= deadline) {
        throw new Error(
          `the terminal never went quiet for ${quietMs}ms within ${options.within ?? this.defaultWithin}ms`,
        );
      }
      await Bun.sleep(Math.max(1, quietMs - quietFor));
    }
  }

  // A screen that has stopped changing: quiet, then two equal captures. A
  // screen still changing at the deadline is an error, not a result: a
  // snapshot of it would record a half-drawn frame.
  async stableScreen(options: WaitOptions = {}): Promise<Screen> {
    const within = options.within ?? this.defaultWithin;
    const deadline = performance.now() + within;
    let previous: Screen | undefined;
    for (;;) {
      await this.waitForIdle({
        within: Math.max(1, deadline - performance.now()),
      });
      const screen = await this.screen();
      if (previous?.equals(screen)) return screen;
      if (performance.now() >= deadline) {
        throw new Error(
          `the screen never held still for two captures within ${within}ms. Last screen:\n${screen.render()}`,
        );
      }
      previous = screen;
    }
  }

  // ---- locators ----------------------------------------------------------

  getByText(pattern: TextPattern): Locator {
    return this.root.getByText(pattern);
  }

  getByStyle(spec: StyleSpec): Locator {
    return this.root.getByStyle(spec);
  }

  region(spec: RegionSpec): Locator {
    return this.root.region(spec);
  }

  row(index: number): Locator {
    return this.root.row(index);
  }

  locator(): Locator {
    return this.root;
  }

  // ---- input -------------------------------------------------------------

  private async act(
    name: string,
    args: readonly unknown[],
    run: () => Promise<void>,
  ): Promise<void> {
    const started = performance.now();
    this.lastInputAt = started;
    try {
      await run();
      this.lastInputAt = performance.now();
      this.trace.action(name, args, started);
    } catch (error) {
      this.trace.action(name, args, started, error);
      throw error;
    }
    if (this.slowMo > 0) await Bun.sleep(this.slowMo);
  }

  async press(key: string, options: PressOptions = {}): Promise<void> {
    const { keys, literal } = toTmuxKey(key);
    const times = options.times ?? 1;
    await this.act(
      "press",
      times === 1 ? [key] : [key, { times }],
      async () => {
        for (let i = 0; i < times; i++)
          await this.pane.sendKeys(keys, { enter: false, literal });
      },
    );
  }

  async type(text: string, options: TypeOptions = {}): Promise<void> {
    await this.act("type", [text], async () => {
      if (!options.delayMs) {
        await this.pane.sendKeys(text, { enter: false, literal: true });
        return;
      }
      for (const ch of text) {
        await this.pane.sendKeys(ch, { enter: false, literal: true });
        await Bun.sleep(options.delayMs);
      }
    });
  }

  // Bracketed paste when the app asked for it (tmux adds the brackets only if
  // the app enabled the mode), plain input otherwise. `loadBuffer` feeds tmux
  // through stdin: `set-buffer` puts the text in the command, which tmux caps
  // at about 16 KB. An empty paste sends nothing, as in a real terminal; tmux
  // would store no buffer for it.
  async paste(text: string): Promise<void> {
    await this.act(
      "paste",
      [text.length > 200 ? `${text.slice(0, 200)}…` : text],
      async () => {
        if (text === "") return;
        const name = `tui-test-${Date.now().toString(36)}`;
        await this.server.loadBuffer(name, text);
        await this.pane.cmd("paste-buffer", ["-p", "-d", "-b", name]);
      },
    );
  }

  async resize(size: Size): Promise<void> {
    await this.act("resize", [size], async () => {
      await this.window.resize({ width: size.cols, height: size.rows });
      this._size = size;
      this.trace.resize(size.cols, size.rows);
    });
  }

  // Resolves when the app exits. The pane stays (remain-on-exit), so the last
  // screen can still be read.
  async exited(options: WaitOptions = {}): Promise<ExitStatus> {
    const exit = await this.pane.waitForExit({
      timeoutMs: options.within ?? this.defaultWithin,
    });
    return {
      exitCode: exit.exitCode ?? null,
      signalCode: exit.signalCode ?? null,
    };
  }
}
