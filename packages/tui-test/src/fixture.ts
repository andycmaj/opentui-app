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
import type { Size, Terminal } from "./terminal";

const HEADED_SLOWMO_MS = 300;

export interface TuiFixtures {
  readonly term: Terminal;
  readonly app: TuiApp;
  readonly server: Server;
  // The project this run belongs to, when the suite has projects.
  readonly project: Project | undefined;
}

export const TraceMode = {
  ON: "on",
  OFF: "off",
  RETAIN_ON_FAILURE: "retain-on-failure",
} as const;
export type TraceMode = (typeof TraceMode)[keyof typeof TraceMode];

// One environment the suite runs in. With projects, each test runs once per
// project, named "<test> [<project>]", and its snapshots are kept per project.
// Use them to run the same tests with a real time zone, the kitty keyboard
// protocol, a terminal's markers, or another size.
export interface Project {
  readonly name: string;
  readonly env?: Readonly<Record<string, string>>;
  readonly unsetEnv?: readonly string[];
  readonly tmuxOptions?: Readonly<Record<string, string>>;
  readonly size?: Size;
}

export interface DefineTuiOptions extends LaunchOptions {
  readonly projects?: readonly Project[];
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
    ["recording.cast", async () => app.trace.asciicast()],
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

// Registrations per test name in each file, across every defineTui call, so
// two tests with the same name (in different describe blocks) get their own
// artifact directories and retry counts.
const registrations = new Map<string, number>();
const attempts = new Map<string, number>();

function launchOptionsFor(
  options: DefineTuiOptions,
  project: Project | undefined,
): LaunchOptions {
  if (project === undefined) return options;
  return {
    ...options,
    env: { ...options.env, ...project.env },
    unsetEnv: [...(options.unsetEnv ?? []), ...(project.unsetEnv ?? [])],
    tmuxOptions: { ...options.tmuxOptions, ...project.tmuxOptions },
    ...(project.size === undefined ? {} : { size: project.size }),
  };
}

function slowMoFor(
  options: DefineTuiOptions,
  headed: boolean,
): number | undefined {
  // Set, even to 0, the variable wins; watching a test that runs at full
  // speed shows nothing but the end, so headed runs slow down otherwise.
  const fromEnv = process.env.TUITEST_SLOWMO;
  if (fromEnv !== undefined && fromEnv.trim() !== "") return Number(fromEnv);
  return options.slowMo ?? (headed ? HEADED_SLOWMO_MS : undefined);
}

// bun fails a test at its timeout but does not stop the body, so a hung step
// would leave no artifacts and no cleanup. The body gets a deadline a little
// inside bun's, and the rest is kept for writing artifacts and closing.
function bodyDeadline(testTimeout: number): number {
  return testTimeout - Math.min(3_000, Math.max(500, testTimeout * 0.1));
}

class BodyTimeout extends Error {
  constructor(ms: number, testTimeout: number) {
    super(
      `the test body did not finish within ${ms}ms (the test timeout is ${testTimeout}ms; the rest is kept for artifacts and cleanup)`,
    );
    this.name = "BodyTimeout";
  }
}

async function runBody(
  body: TuiTestBody,
  app: TuiApp,
  project: Project | undefined,
  ms: number,
  testTimeout: number,
): Promise<void> {
  const running = body({ term: app.term, app, server: app.server, project });
  // After a timeout the body keeps going against a closed app; its errors
  // then belong to no test.
  running.catch(() => {});
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timedOut = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new BodyTimeout(ms, testTimeout)), ms);
  });
  try {
    await Promise.race([running, timedOut]);
  } finally {
    clearTimeout(timer);
  }
}

export function defineTui(options: DefineTuiOptions): { test: TuiTest } {
  installMatchers();
  const file = callerFile();
  const outputRoot = options.outputDir ?? join(process.cwd(), "test-results");
  const fileSlug =
    file === undefined ? "tests" : slug(relative(process.cwd(), file), 120);
  const testTimeout = options.testTimeout ?? 30_000;
  const projects: readonly (Project | undefined)[] =
    options.projects === undefined || options.projects.length === 0
      ? [undefined]
      : options.projects;

  function timeoutOf(o: TuiTestOptions | undefined): number {
    if (typeof o === "number") return o;
    return o?.timeout ?? testTimeout;
  }

  function run(
    name: string,
    body: TuiTestBody,
    project: Project | undefined,
    timeout: number,
  ): () => Promise<void> {
    const key = `${fileSlug}\0${name}`;
    const nth = (registrations.get(key) ?? 0) + 1;
    registrations.set(key, nth);
    const dirName = `${slug(name)}${nth > 1 ? `-${nth}` : ""}`;
    const id = `${fileSlug}/${dirName}`;
    return async () => {
      const attempt = attempts.get(id) ?? 0;
      attempts.set(id, attempt + 1);
      const headed =
        process.env.TUITEST_HEADED === "1" || options.headed === true;
      const slowMo = slowMoFor(options, headed);
      const app = await launch({
        ...launchOptionsFor(options, project),
        headed,
        ...(slowMo === undefined ? {} : { slowMo }),
      });
      let failure: unknown;
      let failed = false;
      try {
        await runBody(body, app, project, bodyDeadline(timeout), timeout);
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
          `${dirName}${attempt > 0 ? `-retry${attempt}` : ""}`,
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
    o?: TuiTestOptions,
  ): number | { timeout?: number; retry?: number } {
    if (o === undefined) return testTimeout;
    if (typeof o === "number") return o;
    return { timeout: testTimeout, ...o };
  }

  type Register = (
    name: string,
    fn: () => Promise<void>,
    options: number | { timeout?: number; retry?: number },
  ) => void;

  // One bun test per project. `register` is looked up only when a test is
  // registered: under CI=true, bun errors as soon as `test.only` is read.
  function each(register: () => Register) {
    return (name: string, body: TuiTestBody, o?: TuiTestOptions): void => {
      const to = register();
      for (const project of projects) {
        const full = project === undefined ? name : `${name} [${project.name}]`;
        to(full, run(full, body, project, timeoutOf(o)), opts(o));
      }
    };
  }

  const test: TuiTest = Object.assign(
    each(() => bunTest),
    {
      only: each(() => bunTest.only),
      skip: each(() => bunTest.skip),
      todo: (name: string, body?: TuiTestBody, o?: TuiTestOptions) =>
        body === undefined
          ? bunTest.todo(name, () => {})
          : each(() => bunTest.todo)(name, body, o),
      concurrent: each(() => bunTest.concurrent),
      if: (condition: boolean) => each(() => bunTest.if(condition)),
      skipIf: (condition: boolean) => each(() => bunTest.skipIf(condition)),
    },
  );

  return { test };
}
