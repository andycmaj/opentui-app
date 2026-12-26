// Matchers for bun's `expect`.
//
// On `term` or a locator from it, each one re-checks against fresh captures
// until it holds or `within` passes, so a test never sleeps to give the app
// time. `.not` waits for the condition to stop holding. On a Screen (one
// capture, `await term.screen()`) or a locator from it, they check once: that
// is for what must already be true. All of them are async: `await expect(...)`.

import { expect } from "bun:test";
import { Locator } from "./locator";
import {
  describePattern,
  matchesPattern,
  Screen,
  type TextPattern,
} from "./screen";
import {
  describeSpec,
  describeStyle,
  styleMatches,
  type StyleSpec,
} from "./ansi";
import { Terminal, type Cursor, type WaitOptions } from "./terminal";

export interface SnapshotOptions extends WaitOptions {
  // Text that changes between runs (clocks, durations, ids). Each match is
  // replaced by a block of the same width so the layout still shows.
  readonly mask?: readonly RegExp[];
  // Passed to bun's toMatchSnapshot as the snapshot's hint.
  readonly name?: string;
  // Add each row's styled runs under the text, so a lost highlight or a
  // changed color fails the snapshot too.
  readonly styles?: boolean;
}

export interface CursorExpectation {
  readonly row: number;
  readonly col: number;
  // Also require the cursor shown (true) or hidden (false).
  readonly visible?: boolean;
}

declare module "bun:test" {
  interface Matchers<T> {
    toContainText(expected: TextPattern, options?: WaitOptions): Promise<void>;
    toHaveText(expected: TextPattern, options?: WaitOptions): Promise<void>;
    toBeVisible(options?: WaitOptions): Promise<void>;
    toHaveCount(count: number, options?: WaitOptions): Promise<void>;
    toMatchScreenSnapshot(options?: SnapshotOptions): Promise<void>;
    toHaveStyle(spec: StyleSpec, options?: WaitOptions): Promise<void>;
    toHaveCursorAt(
      position: CursorExpectation,
      options?: WaitOptions,
    ): Promise<void>;
  }
}

// `term` is absent for a Screen: there is nothing to wait on.
interface Target {
  readonly term: Terminal | undefined;
  readonly locator: Locator;
}

function targetOf(received: unknown, matcher: string): Target {
  if (received instanceof Terminal)
    return { term: received, locator: received.locator() };
  if (received instanceof Screen)
    return { term: undefined, locator: received.locator() };
  if (received instanceof Locator) {
    if (received.source instanceof Terminal)
      return { term: received.source, locator: received };
    if (received.source instanceof Screen)
      return { term: undefined, locator: received };
  }
  throw new TypeError(
    `${matcher} expects a Terminal, a Screen or a Locator from tui-test, got ${String(received)}`,
  );
}

const VERBS: Readonly<Record<string, string>> = {
  toContainText: "to contain text",
  toHaveText: "to have text",
  toBeVisible: "to be visible",
  toHaveCount: "to have count",
  toHaveStyle: "to have style",
};

interface Check {
  readonly pass: boolean;
  readonly actual: string;
  // False when there was nothing to judge (no match yet): neither the
  // assertion nor its `.not` holds, so the wait goes on.
  readonly decided?: boolean;
}

interface Outcome {
  readonly pass: boolean;
  readonly message: () => string;
}

async function retry(
  matcher: string,
  received: unknown,
  isNot: boolean,
  expected: string,
  options: WaitOptions | undefined,
  check: (screen: Screen, locator: Locator) => Check,
): Promise<Outcome> {
  const { term, locator } = targetOf(received, matcher);
  const holds = (c: Check): boolean => c.decided !== false && c.pass !== isNot;
  const describe = (): string =>
    `Expected ${locator.description} ${isNot ? "not " : ""}${VERBS[matcher] ?? matcher}${expected === "" ? "" : ` ${expected}`}`;

  if (term === undefined) {
    const screen = await locator.source.screen();
    const c = check(screen, locator);
    return {
      // Undecided fails both ways: bun inverts `pass` for `.not`.
      pass: c.decided === false ? isNot : c.pass,
      message: () =>
        [
          describe(),
          `Received: ${c.actual}`,
          "Checked once (a Screen does not wait). Screen:",
          screen.render(),
        ].join("\n"),
    };
  }

  const started = performance.now();
  const within = options?.within ?? term.defaultWithin;
  const result = await term.waitFor(
    (screen) => {
      const c = check(screen, locator);
      return holds(c) ? c : undefined;
    },
    { within },
  );
  const final = result.value ?? check(result.screen, locator);
  term.trace.assert({
    matcher,
    target: locator.description,
    expected,
    pass: holds(final),
    negated: isNot,
    durationMs: Math.round(performance.now() - started),
    captures: result.captures,
  });
  return {
    pass: final.decided === false ? isNot : final.pass,
    message: () =>
      [
        describe(),
        `Received: ${final.actual}`,
        `Waited ${within}ms (${result.captures} captures). Last screen:`,
        result.screen.render(),
      ].join("\n"),
  };
}

function quote(text: string): string {
  return text.includes("\n") ? `\n${text}` : JSON.stringify(text);
}

function exactly(text: string, pattern: TextPattern): boolean {
  if (typeof pattern === "string") return text.trim() === pattern.trim();
  return matchesPattern(text, pattern);
}

export function applyMask(text: string, masks: readonly RegExp[]): string {
  let out = text;
  for (const mask of masks) {
    const global = mask.global
      ? mask
      : new RegExp(mask.source, `${mask.flags}g`);
    out = out.replace(global, (hit) => "█".repeat(Bun.stringWidth(hit)));
  }
  return out;
}

let installed = false;

export function installMatchers(): void {
  if (installed) return;
  installed = true;
  expect.extend({
    async toContainText(
      received: unknown,
      expected: TextPattern,
      options?: WaitOptions,
    ) {
      return retry(
        "toContainText",
        received,
        this.isNot,
        describePattern(expected),
        options,
        (screen, loc) => {
          const text = loc.textIn(screen);
          return { pass: matchesPattern(text, expected), actual: quote(text) };
        },
      );
    },

    async toHaveText(
      received: unknown,
      expected: TextPattern,
      options?: WaitOptions,
    ) {
      return retry(
        "toHaveText",
        received,
        this.isNot,
        describePattern(expected),
        options,
        (screen, loc) => {
          const text = loc.textIn(screen);
          return { pass: exactly(text, expected), actual: quote(text) };
        },
      );
    },

    async toBeVisible(received: unknown, options?: WaitOptions) {
      return retry(
        "toBeVisible",
        received,
        this.isNot,
        "",
        options,
        (screen, loc) => {
          const count = loc.resolve(screen).length;
          return { pass: count > 0, actual: `${count} matches` };
        },
      );
    },

    async toHaveCount(received: unknown, count: number, options?: WaitOptions) {
      return retry(
        "toHaveCount",
        received,
        this.isNot,
        String(count),
        options,
        (screen, loc) => {
          const n = loc.resolve(screen).length;
          return { pass: n === count, actual: `${n} matches` };
        },
      );
    },

    async toHaveStyle(
      received: unknown,
      spec: StyleSpec,
      options?: WaitOptions,
    ) {
      return retry(
        "toHaveStyle",
        received,
        this.isNot,
        describeSpec(spec),
        options,
        (screen, loc) => {
          const matches = loc.resolve(screen);
          let cells = 0;
          for (const match of matches) {
            const rows = screen.cellsIn(match);
            for (const [i, row] of rows.entries()) {
              for (const cell of row) {
                cells++;
                if (!styleMatches(cell.style, spec)) {
                  return {
                    pass: false,
                    actual: `${JSON.stringify(cell.grapheme)} at row ${match.top + i} col ${cell.col} is ${describeStyle(cell.style)}`,
                  };
                }
              }
            }
          }
          // No cells (no match, or a blank area) proves nothing either way.
          if (cells === 0) {
            return {
              pass: false,
              decided: false,
              actual:
                matches.length === 0
                  ? "no matches"
                  : `${matches.length} matches with no drawn cells`,
            };
          }
          return {
            pass: true,
            actual: `${matches.length} matches, ${cells} cells, all ${describeSpec(spec)}`,
          };
        },
      );
    },

    async toHaveCursorAt(
      received: unknown,
      want: CursorExpectation,
      options?: WaitOptions,
    ) {
      if (!(received instanceof Terminal)) {
        throw new TypeError("toHaveCursorAt expects the Terminal (`term`)");
      }
      const term = received;
      const isNot = this.isNot;
      const holds = (c: Cursor): boolean =>
        c.row === want.row &&
        c.col === want.col &&
        (want.visible === undefined || c.visible === want.visible);
      const started = performance.now();
      const within = options?.within ?? term.defaultWithin;
      const result = await term.poll(
        () => term.cursor(),
        (c) => (holds(c) !== isNot ? c : undefined),
        { within },
      );
      const cursor = result.state;
      const expected = `row ${want.row} col ${want.col}${want.visible === undefined ? "" : want.visible ? " (shown)" : " (hidden)"}`;
      term.trace.assert({
        matcher: "toHaveCursorAt",
        target: "cursor",
        expected,
        pass: holds(cursor) !== isNot,
        negated: isNot,
        durationMs: Math.round(performance.now() - started),
        captures: result.captures,
      });
      const screen = await term.screen();
      return {
        pass: holds(cursor),
        message: () =>
          [
            `Expected the cursor ${isNot ? "not " : ""}at ${expected}`,
            `Received: row ${cursor.row} col ${cursor.col} (${cursor.visible ? "shown" : "hidden"})`,
            `Waited ${within}ms (${result.captures} reads). Screen:`,
            screen.render(),
          ].join("\n"),
      };
    },

    async toMatchScreenSnapshot(received: unknown, options?: SnapshotOptions) {
      const { term, locator } = targetOf(received, "toMatchScreenSnapshot");
      // On `term`, wait until the screen holds still (and has had a moment
      // after the last input); a Screen is compared as captured.
      const screen =
        term === undefined
          ? await locator.source.screen()
          : await term.stableScreen(options);
      let text = applyMask(locator.textIn(screen), options?.mask ?? []);
      if (options?.styles === true) {
        const layers = locator.resolve(screen).map((m) => screen.styleLayer(m));
        text += `\n--- styles ---\n${layers.join("\n")}`;
      }
      // bun's own snapshot store, so `-u` and __snapshots__ work as usual.
      if (options?.name === undefined) expect(text).toMatchSnapshot();
      else expect(text).toMatchSnapshot(options.name);
      return { pass: true, message: () => "screen matched its snapshot" };
    },
  });
}
