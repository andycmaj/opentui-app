// Auto-waiting matchers for bun's `expect`.
//
// Each one re-checks against fresh captures until it holds or the timeout
// passes, so a test never sleeps to give the app time. `.not` waits for the
// condition to stop holding. All of them are async: `await expect(...)`.

import { expect } from "bun:test";
import { Locator } from "./locator";
import {
  describePattern,
  matchesPattern,
  type Screen,
  type TextPattern,
} from "./screen";
import { Terminal, type WaitOptions } from "./terminal";

export interface SnapshotOptions extends WaitOptions {
  // Text that changes between runs (clocks, durations, ids). Each match is
  // replaced by a block of the same width so the layout still shows.
  readonly mask?: readonly RegExp[];
  // Passed to bun's toMatchSnapshot as the snapshot's hint.
  readonly name?: string;
}

declare module "bun:test" {
  interface Matchers<T> {
    toContainText(expected: TextPattern, options?: WaitOptions): Promise<void>;
    toHaveText(expected: TextPattern, options?: WaitOptions): Promise<void>;
    toBeVisible(options?: WaitOptions): Promise<void>;
    toHaveCount(count: number, options?: WaitOptions): Promise<void>;
    toMatchScreenSnapshot(options?: SnapshotOptions): Promise<void>;
  }
}

interface Target {
  readonly term: Terminal;
  readonly locator: Locator;
}

function targetOf(received: unknown, matcher: string): Target {
  if (received instanceof Terminal)
    return { term: received, locator: received.locator() };
  if (received instanceof Locator && received.source instanceof Terminal) {
    return { term: received.source, locator: received };
  }
  throw new TypeError(
    `${matcher} expects a Terminal or a Locator from tui-test, got ${String(received)}`,
  );
}

const VERBS: Readonly<Record<string, string>> = {
  toContainText: "to contain text",
  toHaveText: "to have text",
  toBeVisible: "to be visible",
  toHaveCount: "to have count",
};

interface Check {
  readonly pass: boolean;
  readonly actual: string;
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
  const started = performance.now();
  const timeout = options?.timeout ?? term.defaultTimeout;
  const result = await term.waitFor(
    (screen) => {
      const c = check(screen, locator);
      return c.pass !== isNot ? c : undefined;
    },
    { timeout },
  );
  const final = result.value ?? check(result.screen, locator);
  term.trace.assert({
    matcher,
    target: locator.description,
    expected,
    pass: final.pass !== isNot,
    negated: isNot,
    durationMs: Math.round(performance.now() - started),
    captures: result.captures,
  });
  return {
    pass: final.pass,
    message: () =>
      [
        `Expected ${locator.description} ${isNot ? "not " : ""}${VERBS[matcher] ?? matcher}${expected === "" ? "" : ` ${expected}`}`,
        `Received: ${final.actual}`,
        `Waited ${timeout}ms (${result.captures} captures). Last screen:`,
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

    async toMatchScreenSnapshot(received: unknown, options?: SnapshotOptions) {
      const { term, locator } = targetOf(received, "toMatchScreenSnapshot");
      const screen = await term.stableScreen(options);
      const text = applyMask(locator.textIn(screen), options?.mask ?? []);
      // bun's own snapshot store, so `-u` and __snapshots__ work as usual.
      if (options?.name === undefined) expect(text).toMatchSnapshot();
      else expect(text).toMatchSnapshot(options.name);
      return { pass: true, message: () => "screen matched its snapshot" };
    },
  });
}
