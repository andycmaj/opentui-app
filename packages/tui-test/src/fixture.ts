// `defineTui()` gives a test file its own `test`, the way Playwright's
// fixtures do. bun test has no fixtures and no test info: hooks cannot tell
// which test ran or whether it failed. So the wrapper owns the lifecycle
// itself: it launches the app, runs the body, catches the failure to write
// artifacts while the app is still up, tears everything down, and rethrows.

import { test as bunTest } from "bun:test";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join, relative } from "node:path";
import type { Server } from "libtmux";
import { launch, type LaunchOptions, type TuiApp } from "./launch";
import { installMatchers } from "./matchers";
import type { Terminal } from "./terminal";

const HEADED_SLOWMO_MS = 300;

export interface TuiFixtures {
  readonly term: Terminal;
  readonly app: TuiApp;
  readonly server: Server;
}

export const TraceMode = {
  ON: "on",
  OFF: "off",
  RETAIN_ON_FAILURE: "retain-on-failure",
} as const;
export type TraceMode = (typeof TraceMode)[keyof typeof TraceMode];

export interface DefineTuiOptions extends LaunchOptions {
  // Where failure artifacts go. Default: <cwd>/test-results.
  readonly outputDir?: string;
  readonly trace?: TraceMode;
  // Per-test timeout. E2E tests start a process; bun's 5s default is tight.
  readonly testTimeout?: number;
}

export type TuiTestBody = (fixtures: TuiFixtures) => Promise<void>;
export type TuiTestOptions =
  | number
  | { readonly timeout?: number; readonly retry?: number };

export interface TuiTest {
  (name: string, body: TuiTestBody, options?: TuiTestOptions): void;
  only(name: string, body: TuiTestBody, options?: TuiTestOptions): void;
  skip(name: string, body: TuiTestBody, options?: TuiTestOptions): void;
  todo(name: string, body?: TuiTestBody, options?: TuiTestOptions): void;
  concurrent(name: string, body: TuiTestBody, options?: TuiTestOptions): void;
  if(
    condition: boolean,
  ): (name: string, body: TuiTestBody, options?: TuiTestOptions) => void;
  skipIf(
    condition: boolean,
  ): (name: string, body: TuiTestBody, options?: TuiTestOptions) => void;
}

export function slug(text: string, max = 80): string {
  const s = text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return s.slice(0, max).replace(/-+$/, "") || "test";
}

// The test file that called defineTui, read off the stack: bun gives a test
// no way to ask for its own file.
function callerFile(): string | undefined {
  const here = import.meta.dir;
  for (const line of (new Error().stack ?? "").split("\n")) {
    const match = /(\/[^():]+):\d+:\d+/.exec(line);
    const file = match?.[1];
    if (file && !file.startsWith(here)) return file;
  }
  return undefined;
}

function envTrace(): TraceMode | undefined {
  const value = process.env.TUITEST_TRACE;
  return value === "on" || value === "off" || value === "retain-on-failure"
    ? value
    : undefined;
}

function errorText(error: unknown): string {
  if (error instanceof Error) return `${error.message}\n\n${error.stack ?? ""}`;
  return String(error);
}

async function writeArtifacts(
  app: TuiApp,
  dir: string,
  failure: unknown,
): Promise<void> {
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const { term } = app;
  // Each piece on its own: a dead pane or server must not cost the others.
  const writes: [string, () => Promise<string>][] = [
    ["screen.txt", async () => (await term.screen()).render() + "\n"],
    ["screen.ansi", async () => (await term.ansi()) + "\n"],
    [
      "recording.cast",
      async () => app.trace.asciicast(term.size.cols, term.size.rows),
    ],
    ["trace.json", async () => JSON.stringify(app.trace.events, null, 1)],
  ];
  if (failure !== undefined)
    writes.push(["error.txt", async () => errorText(failure)]);
  for (const [name, read] of writes) {
    try {
      writeFileSync(join(dir, name), await read());
    } catch (error) {
      writeFileSync(join(dir, `${name}.unavailable`), errorText(error));
    }
  }
  if (existsSync(app.logPath)) copyFileSync(app.logPath, join(dir, "app.log"));
}

function annotate(failure: unknown, note: string): void {
  if (failure instanceof Error) failure.message += `\n\n${note}`;
}

export function defineTui(options: DefineTuiOptions): { test: TuiTest } {
  installMatchers();
  const file = callerFile();
  const outputRoot = options.outputDir ?? join(process.cwd(), "test-results");
  const fileSlug =
    file === undefined ? "tests" : slug(relative(process.cwd(), file), 120);
  const testTimeout = options.testTimeout ?? 30_000;
  const attempts = new Map<string, number>();

  function run(name: string, body: TuiTestBody): () => Promise<void> {
    return async () => {
      const attempt = attempts.get(name) ?? 0;
      attempts.set(name, attempt + 1);
      const headed =
        process.env.TUITEST_HEADED === "1" || options.headed === true;
      // Watching a test that runs at full speed shows nothing but the end;
      // headed runs slow down unless told otherwise.
      const slowMo =
        Number(process.env.TUITEST_SLOWMO ?? "") ||
        options.slowMo ||
        (headed ? HEADED_SLOWMO_MS : undefined);
      const app = await launch({
        ...options,
        headed,
        ...(slowMo === undefined ? {} : { slowMo }),
      });
      let failure: unknown;
      let failed = false;
      try {
        await body({ term: app.term, app, server: app.server });
      } catch (error) {
        failure = error;
        failed = true;
      }

      const mode = envTrace() ?? options.trace ?? TraceMode.RETAIN_ON_FAILURE;
      const notes: string[] = [];
      if (
        mode === TraceMode.ON ||
        (mode === TraceMode.RETAIN_ON_FAILURE && failed)
      ) {
        const dir = join(
          outputRoot,
          fileSlug,
          `${slug(name)}${attempt > 0 ? `-retry${attempt}` : ""}`,
        );
        try {
          await writeArtifacts(app, dir, failed ? failure : undefined);
          notes.push(`Artifacts: ${relative(process.cwd(), dir) || dir}`);
        } catch (error) {
          notes.push(
            `Artifacts could not be written to ${dir}: ${String(error)}`,
          );
        }
      }

      if (failed && process.env.TUITEST_KEEP === "1") {
        notes.push(
          `Kept the tmux server for inspection: tmux -S ${join(app.dir, "s")} attach`,
        );
      } else {
        await app.close();
      }

      if (failed) {
        annotate(failure, notes.join("\n"));
        throw failure;
      }
    };
  }

  function opts(
    options?: TuiTestOptions,
  ): number | { timeout?: number; retry?: number } {
    if (options === undefined) return testTimeout;
    if (typeof options === "number") return options;
    return { timeout: testTimeout, ...options };
  }

  const test: TuiTest = Object.assign(
    (name: string, body: TuiTestBody, o?: TuiTestOptions) =>
      bunTest(name, run(name, body), opts(o)),
    {
      only: (name: string, body: TuiTestBody, o?: TuiTestOptions) =>
        bunTest.only(name, run(name, body), opts(o)),
      skip: (name: string, body: TuiTestBody, o?: TuiTestOptions) =>
        bunTest.skip(name, run(name, body), opts(o)),
      todo: (name: string, body?: TuiTestBody, o?: TuiTestOptions) =>
        body === undefined
          ? bunTest.todo(name, () => {})
          : bunTest.todo(name, run(name, body), opts(o)),
      concurrent: (name: string, body: TuiTestBody, o?: TuiTestOptions) =>
        bunTest.concurrent(name, run(name, body), opts(o)),
      if:
        (condition: boolean) =>
        (name: string, body: TuiTestBody, o?: TuiTestOptions) =>
          bunTest.if(condition)(name, run(name, body), opts(o)),
      skipIf:
        (condition: boolean) =>
        (name: string, body: TuiTestBody, o?: TuiTestOptions) =>
          bunTest.skipIf(condition)(name, run(name, body), opts(o)),
    },
  );

  return { test };
}
