# tui-test: Playwright-style end-to-end tests for terminal UIs

Status: design, no code yet (AUG-0095). Built on `libtmux` 0.1.2 (libtmux-ts)
and `bun test` 1.4.4, with tmux 3.8. Each "verified" claim below was checked
with a throwaway probe against those versions; the rest are marked as
assumptions or open questions.

## Why

Today our TUIs are tested in two ways. Pure logic gets unit tests. The UI
gets checked by hand with `tmux capture-pane` (see AGENTS.md "Verify"), or by
ad-hoc helpers such as aug's `test/mux-tmux.test.ts`, which polls with
`Bun.sleep(50)` loops. We want what Playwright gives web apps: start the real
app in a real terminal, drive it with keys, and wait on assertions instead of
sleeping. When a test fails we want to see what the screen showed. We also
want performance budgets on the same harness.

## What it looks like to a test author

```ts
// apps/example/e2e/tasks.e2e.test.ts
import { expect } from "bun:test";
import { defineTui, opentuiApp } from "@andycmaj/tui-test";

const { test } = defineTui({
  app: opentuiApp({ cwd: "apps/example", entry: "./src/index.tsx" }),
  size: { cols: 100, rows: 30 },
  env: { TZ: "UTC" },
});

test("j moves the cursor and the detail pane follows", async ({ term }) => {
  await expect(term).toContainText("Tasks"); // auto-waits, default 5s

  await term.press("j");
  await expect(term.getByText(/▸ .* Adopt the theme system/)).toBeVisible();
  await expect(term.region({ left: 44, top: 1, width: 56 })).toContainText(
    "Adopt the theme system",
  );

  await term.press("?");
  await expect(term).toMatchScreenSnapshot(); // waits for a stable screen first

  await term.press("Escape");
  await expect(term).not.toContainText("Keybindings"); // .not waits for absence
});

test("narrow terminal", async ({ term }) => {
  await term.resize({ cols: 60, rows: 20 });
  await expect(term.row(-1)).toHaveText(/\? help/);
});

test("paste into the palette", async ({ term }) => {
  await term.press(":");
  await term.paste("toast hello"); // bracketed paste
  await term.press("Enter");
  await expect(term.getByText("hello")).toBeVisible({ timeout: 2_000 });
});
```

### Surface

`term` (one per test) has these actions:

| Call                                       | Does                                                                                        | libtmux under it                                                                                                             |
| ------------------------------------------ | ------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `press("Control+c" \| "j" \| "Shift+Tab")` | one key or chord, Playwright key names mapped to tmux names (`C-c`, `BTab`, `Escape`, `Up`) | `pane.sendKeys(k, { enter: false })`                                                                                         |
| `type("text", { delayMs? })`               | literal text, optional per-key delay                                                        | `sendKeys(t, { literal: true, enter: false })`                                                                               |
| `paste("text")`                            | bracketed paste                                                                             | `server.setBuffer` + `pane.cmd("paste-buffer", "-p", ...)`. `Pane.pasteBuffer` does not pass `-p`, so we call `cmd` directly |
| `resize({ cols, rows })`                   | resize the window; the app gets SIGWINCH                                                    | `window.resize({ width, height })`, verified detached                                                                        |
| `mouse.click(x, y)` (phase 4)              | writes SGR mouse bytes literally                                                            | `sendKeys("\x1b[<0;x;yM", { literal: true })`                                                                                |
| `screen()`                                 | immutable `Screen` now                                                                      | `pane.capture()`, plus `capture({ escapeSequences: true })` for styles and `#{cursor_x},#{cursor_y}`                         |
| `waitForIdle({ quietMs })`                 | no output for `quietMs`                                                                     | control-mode `%output` events                                                                                                |
| `app.exited()`                             | exit code                                                                                   | `pane.waitForExit` (tmux 3.8)                                                                                                |

**Locators** are lazy, the way Playwright's are. A locator stores a query and
runs it again on every fresh capture:

- `getByText(string | RegExp)` returns the matching cells (row, col, width).
  `.nth(i)`, `.count()`, `.first()`.
- `row(n)` (negative counts from the bottom), `region({ top, left, width, height })`.
- `within(locator)` chains a query inside another. Example:
  `term.region(...).getByText(...)`.
- `getByStyle({ inverse?, bold?, fg?, bg? })` (phase 2). This matters for
  OpenTUI, where the selected row and the focused pane are often shown only by
  color. It works by parsing SGR codes from `capture -e`.
- `boxTitled("Tasks")` is an open question. It would be a heuristic that finds
  a box-drawing border with a title.

**Matchers** are registered with `expect.extend` and are all auto-waiting:
`toContainText`, `toHaveText` (exact, after trimming), `toBeVisible`,
`toHaveCount`, `toHaveStyle`, `toHaveCursorAt`, `toMatchScreenSnapshot`, and
`toHaveExited(code?)`. Each one takes `{ timeout }`. `.not` waits for the
condition to become false; we read `this.isNot`, which bun supports
(verified).

**Snapshots.** `toMatchScreenSnapshot({ mask?, styles? })` works like this:

1. Wait until the screen is stable: two captures in a row are equal, and no
   output arrived for 50 ms.
2. Trim trailing spaces and apply masks. A mask is a regex such as
   `/\d+[smh] ago/`, and each match is replaced with `█` of the same width.
3. Call bun's own `expect(text).toMatchSnapshot()`. Bun accepts a snapshot
   call from inside a custom matcher (verified), so `-u`, `__snapshots__` and
   inline snapshots work the way they do for any other bun snapshot.

With `styles: true`, the snapshot also includes a compact style layer.

## Architecture

```
test file (bun test, *.e2e.test.ts)
 └─ @andycmaj/tui-test
     ├─ defineTui()      fixture + test wrapper: lifecycle, artifacts, timeouts
     ├─ Terminal         actions (press/type/paste/resize), owns one Pane
     ├─ Screen/Locator   immutable capture (lines, cursor, styled cells) + lazy queries
     ├─ Waiter           wakes on control-mode %output, re-captures; 1s fallback poll
     ├─ matchers         expect.extend, auto-wait over Waiter
     ├─ Recorder         asciicast + action trace + tmux invocation log
     └─ perf             black-box timers, profiler flags, in-app probe reader
 └─ libtmux  Server(socketPath in mkdtemp, configFile=/dev/null, onInvocation)
             newSession({width,height,environment,shellCommand}) · Pane.sendKeys/capture/
             waitForText/waitForExit · Window.resize · Server.connect().subscribe()
 └─ tmux 3.8 (waitForText/waitForExit/waitForCommand need ≥3.8; core API ≥3.3a)
 app process in the pane ──(optional) TUITEST_PERF jsonl──▶ perf reader
```

### Waiting

We do not use sleeps. The Waiter subscribes to `server.connect({ target })`
events before it acts. Every `%output` event for the pane marks the screen
dirty. A dirty screen is captured again, at most once every 16 ms, and the
predicate is re-checked. A 1 s fallback poll covers the case where an event is
missed. This is the same strategy libtmux's own `Pane.waitForText` uses, which
re-reads on output events, at most every 50 ms, plus once a second. For a
plain text wait we can call `waitForText` directly. The general matchers need
our own loop, because they check regions, styles and counts.

One gotcha from a probe: `server.watch()` returns a stream that can be
iterated only once. Each wait needs its own view, so we use `connect()` with
one `subscribe()` per wait. Attaching that control client did not resize a
120x40 window (verified).

### Isolation and lifecycle

- **One private tmux server per test.** Its socket is
  `mkdtemp($TMPDIR/tt-<pid>-)/s`, created with `configFile: "/dev/null"`.
  This is stricter than one session per test, and it costs only a few ms. It
  also makes cleanup a single `kill-server` with no cross-test leaks. A shared
  server per worker with one session per test is a later optimization, if
  startup cost turns out to matter. Keep the path short: macOS limits socket
  paths to 104 bytes.
- **Pinned environment** for deterministic output: `TERM` left to tmux's `default-terminal` (`tmux-256color` where the
  terminfo exists), `COLORTERM=truecolor`, `LANG=en_US.UTF-8` (character widths depend on it),
  `TZ=UTC`, `NO_COLOR` unset, and an empty `TMUX_TMPDIR`. tmux options are
  `extended-keys` (see open questions) and `escape-time 0`. Without
  `escape-time 0`, a bare `Escape` gets delayed or merged with the next key.
- **The window size is set at creation**, with `newSession({ width, height })`.
  A detached session defaults to 80x24, and a width-aware app has already laid
  itself out at that size by the time we could resize it (the libtmux docs say
  so).
- **Cleanup** runs in the wrapper's `finally`:
  1. Write artifacts if the test failed.
  2. Quit the app gracefully if profiling is on, so the profile gets flushed.
  3. Call `server.kill()`.
  4. Remove the socket directory.

  The tmux server daemonizes, so `bun test --no-orphans` cannot reach it. A
  crashed run is covered two ways:
  - A **sweep at startup**: a module imported by the framework kills every
    `tt-<pid>-*` server whose pid is dead.
  - The tmux default `exit-empty on`: once the app exits, its session closes
    and the server exits.

  libtmux's `server.spawn(..., { orphanAfterMs })` has a lease that does the
  same thing. We will use it if spawn can take a window size; see the open
  questions.

- **Parallelism**:
  - `bun test --parallel=N` runs test files in N worker processes (bun 1.4,
    implies `--isolate`).
  - Inside a file, tests are serial by default. `test.concurrent` is opt-in,
    because each test has its own server and nothing else is shared.
  - `--shard`/`--timings` split the suite across CI jobs.
  - Perf tests run alone: `--parallel=1`, no concurrency.

### Plugging into bun test

What bun gives us (verified on 1.4.4):

- `expect.extend` with async matchers and `this.isNot`.
- Snapshots: `toMatchSnapshot`/`toMatchInlineSnapshot` work from inside a
  matcher, and `-u` updates them.
- `onTestFinished`, `afterEach`.
- Run control: `--retry` and `{ retry }`, `--timeout` and `{ timeout }`,
  `--bail`, `-t`, `--parallel`, `--shard`, `--timings`.
- Reporters: `--reporter=junit|dots`, `--only-failures`.
- `--no-orphans`.

What it does not give us, and how we cover each gap:

| Missing in bun test                                                                                                       | Workaround                                                                                                                                                                                               |
| ------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Fixtures (`test.extend`, `test.use`): `test.extend` is `undefined`                                                        | `defineTui(opts)` returns a `test` that wraps bun's `test`, builds `{ term, app, server, perf }`, and tears it all down. It also exposes `.only`, `.skip`, `.todo`, `.concurrent`, `.each`.              |
| Test info: hooks don't know the test name or whether it passed; `expect.getState` is absent; `afterEach` gets only `done` | The wrapper knows the name and catches the error itself. It uses that to write artifacts and then rethrows. It counts attempts under `--retry` itself.                                                   |
| Custom reporter API: only console, dots and junit exist                                                                   | Artifacts are written to `test-results/<file>/<test>/`. The failure message includes the last screen and the artifact path. A later `tui-test report` command builds HTML from junit plus the artifacts. |
| Auto-waiting assertions, a default timeout for `expect`                                                                   | Our matchers. The default is 5 s and can be set in `defineTui`.                                                                                                                                          |
| A per-test timeout big enough for e2e (bun's default is 5 s)                                                              | The wrapper defaults to 30 s per test, set through bun's `{ timeout }`.                                                                                                                                  |
| `expect.soft`                                                                                                             | Not planned. `expect.soft` can't be added, and our own soft mode would need its own failure reporting.                                                                                                   |
| Benchmarks (`bench()`)                                                                                                    | A `perfTest` helper (see Perf).                                                                                                                                                                          |

Matcher types come from `declare module "bun:test" { interface Matchers<T> { ... } }`.
Async matchers must be awaited. That makes `await expect(...)` mandatory, the
same rule Playwright has, and an oxlint rule (`no-floating-promises`) catches
a missing `await`.

## Failure diagnostics

`trace: "retain-on-failure"` is the default. `"on"` and `"off"` are also
available, and `TUITEST_TRACE` overrides the setting. Each failed test writes
these files to `test-results/<file-slug>/<test-slug>[-retryN]/`:

- `screen.txt`: the final plain screen, with row and column rulers.
- `screen.ansi`: the final screen with SGR codes. `cat` it to see the colors.
- `recording.cast`: an asciicast v2 file built from timestamped `%output`
  events, from launch to failure. Play it with `asciinema play`. OpenTUI
  apps run in the alternate screen, which has no scrollback, so this
  recording is the pane's history.
- `trace.json`: every action with its time, arguments, duration, screen after
  the action, and the last screens a matcher saw while retrying. It also has
  each tmux invocation from libtmux `onInvocation` (commands, `durationMs`,
  `queuedMs`, exit code).
- `app.log`: the app's stderr. The launcher redirects it with
  `2>>$ARTIFACTS/app.log`. Whether OpenTUI's console overlay output can be routed there too is unverified.
- `perf.jsonl`: written if the perf probe was on.

The thrown error has a short form: the matcher, the expected value, the last
screen with row numbers (or a diff, for a snapshot) and the artifact path.

Debug modes:

- `TUITEST_KEEP=1` leaves the server running after a failure and prints
  `tmux -S <sock> attach`.
- `TUITEST_HEADED=1` opens a read-only `attach -r` in a split of the current
  tmux pane, so you can watch the test run live. This is the counterpart of
  Playwright's headed mode.
- `TUITEST_SLOWMO=200` waits between actions.

## Performance testing

The answer has three layers. Each costs more app cooperation than the one
before it, and each catches more.

**1. Black-box timings, with no app changes.** The harness measures with
`performance.now()` around actions and events:

- **Launch to first meaningful screen**: from the launch to the first
  `waitForText`. A probe of `apps/example` took about 430 ms, including bun
  startup.
- **Key to first output byte**: from `sendKeys` to the first `%output` for
  the pane. A probe measured 6–22 ms.
- **Key to settled screen**: until the next quiet period. A probe measured
  11–28 ms when polling captures.
- **Resize to repaint.**
- **Process RSS and CPU**: sampled from `#{pane_pid}` with `ps`, across N
  repeated actions. This catches leaks, for example scrolling a list 1000
  times and asserting RSS growth stays under X MB.

Every libtmux call starts a `tmux` process, which takes roughly 5–10 ms. That
noise is fine for budgets and regressions. It is not fine for per-frame work.
`perfTest(name, fn, { iterations, warmup })` runs the body N times and reports
p50, p95 and max. It compares them with a committed baseline
(`__perf__/<file>.json`, rewritten when `TUITEST_UPDATE_PERF=1`), with a
tolerance. On CI it warns rather than fails until the numbers prove stable.

**2. Profiling, which also needs no app changes.** Bun 1.4 can profile a run
with `--cpu-prof`, `--cpu-prof-dir`, `--cpu-prof-md` (markdown that grep can
search and an agent can read), `--heap-prof` and `--heap-prof-md`.
`launch({ profile: "cpu" | "heap" })`, or `TUITEST_PROFILE`, adds those flags
and points the output at the artifacts directory. The profile is written only
when the process exits, so the wrapper quits the app with its quit key and
waits for `waitForExit` before it kills the server. A perf test that breaks
its budget reruns once with profiling on and attaches the profile.

**3. In-app probe, which needs a small hook in `@andycmaj/opentui-app`.** Only
the app knows its frame times and when its data arrived. OpenTUI's renderer
already has `gatherStats`, `getStats()` (`fps`, `frameTimes`,
`averageFrameTime`, `maxFrameTime`) and frame events. The proposal:

- When `TUITEST_PERF=<path>` is set, `runApp` turns on `gatherStats` and
  appends JSONL to that file. It writes:
  - `frame` events: id, timestamp, duration.
  - A `ready` mark after the first frame following mount.
  - Any `perf.mark(name)` or `perf.measure(name, start)` the app calls
    itself, for example `data:loaded` or `list:rendered`.
- The core library exports `perf.mark()`, which costs nothing when the
  variable is unset.
- The test side reads the file:
  - `await app.perf.waitForMark("data:loaded")`. This is also a deterministic
    way to wait for readiness, better than guessing from screen text.
  - `expect(app.perf.frames().p95).toBeLessThan(16)`.
  - `app.perf.measure("data:loaded")`.

A file is simpler than a socket, works in a compiled binary, and adds no
dependencies. Phase 3 checks whether Bun's `PerformanceObserver` can see
`performance.mark` calls. If it can, the hook can mirror standard marks
instead of adding a parallel API.

**What OpenTUI and Solid already provide** (checked in @opentui/core 0.5.12
and solid-js 1.9.12):

- **OpenTUI renderer stats.** `getStats()` returns the JS side's `fps`,
  `frameTimes`, `averageFrameTime`, `maxFrameTime` and `frameCallbackTime`.
  `getNativeStats()` returns the Zig side's `nativeRenderTime`,
  `nativeStdoutWriteTime`, `cellsUpdated` and `averageCellsUpdated`.
  `cellsUpdated` per key press is a measure of how well the diff renderer
  avoids repainting, and unlike a timing it barely varies between runs.
- **OpenTUI events.** `frame` (frame id), and `memory:snapshot` every
  `memorySnapshotInterval` ms (`heapUsed`, `heapTotal`, `arrayBuffers`). The
  probe can forward both to the JSONL file.
- **OpenTUI environment variables, which need no code:**
  - `OTUI_SHOW_STATS=1` shows the debug overlay at startup. A screen
    snapshot can read it, which makes it a crude probe with zero
    integration.
  - `OTUI_TRACE_FFI=1` times every FFI call and writes a table at exit:
    count, total, average, p50, p90 and p99 per native symbol.
  - `OTUI_STDIN_LOG=<file>` records the raw input bytes, which helps
    diagnose key mapping.
  - `OTUI_DUMP_CAPTURES=1` dumps the captured stdout and console when the
    app exits.
- **Solid DEV hooks.** `DEV.hooks.afterUpdate`, `afterCreateOwner`,
  `afterCreateSignal` and `afterRegisterGraph`. They exist only in the dev
  build, which bun loads only when the launcher adds
  `--conditions=development` next to `--conditions=browser`; without it,
  `DEV` is undefined (verified). With the hooks the probe can count reactive
  work per action: update flushes, and owners and signals created. Those
  counts are deterministic, so a CI budget can fail on them without noise,
  e.g. "pressing `j` causes at most 1 update flush and creates no owners".
  The dev build is slower, so counts and timings come from separate runs.
- **solid-devtools.** `@solid-devtools/logger` (re-runs per computation) is
  built on the same hooks. Whether it runs without a DOM is not verified.
- **In-process (phase 4 backend).** `@opentui/core/testing` has
  `ManualClock` and `TestRecorder`, which give frame counts and frame
  timestamps under a clock the test controls, so they don't depend on
  machine speed.

**Is OpenTelemetry useful here?** Yes, but only as an optional adapter, and
only with instrumentation in the app.

- **Where it helps:** spans that cross process boundaries. A test action
  starts a span. The app turns it into a key handler span, then a GitHub
  fetch, then a render. In aug's case the trace continues into the agents and
  tmux windows it drives. Jaeger or Tempo then shows the whole chain, and
  production and tests share one vocabulary.
- **Why it doesn't fit the core:**
  - The black-box layer already covers the test side.
  - The app side needs instrumentation whatever the transport: someone has to
    write the spans.
  - OpenTelemetry's auto-instrumentation relies on Node module hooks, which
    work unevenly on Bun. This is unverified, and we would have to check it.
  - Adding the SDK as a dependency of every TUI is heavy, compared with a
    JSONL probe that does nothing when it is off.
- **Plan:** build the `perf.mark` and `measure` API so it maps 1:1 onto spans
  and events. Phase 4 then adds the OpenTelemetry pieces:
  1. The harness starts a trace for each test and passes `TRACEPARENT` to the
     app through the environment.
  2. Each action becomes a span.
  3. An app that has OpenTelemetry parents its spans to that trace.
  4. A tiny OTLP/HTTP receiver (`Bun.serve`) in the test process collects the
     spans. A test can assert on them, or export them for viewing.

## Testing OpenTUI apps (example, ghdash, aug)

- **Launching.**
  - `opentuiApp({ cwd, entry })` expands to
    `bun run --conditions=browser --preload @opentui/solid/preload <entry>`,
    the same as the `dev` scripts. A probe drove `apps/example` this way:
    it rendered, resized to 60x20, and the SGR capture worked.
  - `binaryApp(path)` runs a compiled build (ghdash has `build:binary`). A
    compiled build starts faster, and it is what perf baselines should
    measure.
- **Deterministic data** comes from the fixture modes the apps already have:
  - ghdash: `GHDASH_FIXTURE=default`, which never calls GitHub. Tivo mode
    needs a scratch git repo fixture.
  - aug: `AUG_FIXTURE=demo` with `AUG_HOME=<tmpdir>`, and `fake-claude` for
    agents.
  - Clocks: relative times ("3m ago") need either a mask or a time seam in
    the app, such as a `NOW` variable. That is an open question per app.
- **Nested tmux (aug).** Inside the test pane, `TMUX` points at the test's
  private server. aug's `TmuxMux`, through `socketFromEnv`, then opens its
  windows there. The test can then assert on them with
  `server.snapshot().windows.where(...)`. This is a feature: aug's
  orchestration becomes testable end to end. Set `tmuxSocket` in the test's
  config to make sure aug never reaches the owner's real server.
- **Styles carry meaning.** Selection and focus are colors, so style-aware
  locators and matchers are phase 2, not optional extras.
- **Readiness.** Prefer the `ready` mark from `runApp`, which needs probe
  layer 3. Use a screen-text wait otherwise.
- **Two layers, one API (phase 4).**
  - `@opentui/solid` already exports `testRender()`, and
    `@opentui/core/testing` has `createTestRenderer` (`captureCharFrame`,
    `mockInput`, `TestRecorder`, `ManualClock`). These are in-process,
    component-level and fast.
  - If `Screen` and `Terminal` are interfaces, a `testRender` backend can run
    the same locators and matchers with no tmux at all. The test pyramid
    becomes: many in-process component tests, then few real-terminal e2e
    tests, both written the same way.

## Packaging

The framework goes in a new workspace package, `packages/tui-test`, published
as `@andycmaj/tui-test`. It works with any TUI, and `opentuiApp()` is just a
launcher preset. The probe hook (`perf.mark`, the `TUITEST_PERF` writer) goes
in `@andycmaj/opentui-app` core, guarded by the environment variable. It adds
no dependencies. `libtmux` is a dependency of tui-test only. E2E files are
named `*.e2e.test.ts`. The root `bun test` skips them with
`--path-ignore-patterns`, and `bun run test:e2e` runs them on purpose. CI
needs a tmux 3.8 binary.

## Open questions

1. **Server per test or session per test.** The design starts with a server
   per test. Measure the startup cost before optimizing.
2. **`server.spawn` or `newSession({ shellCommand })` to launch.**
   - `spawn` has the orphan lease, `Program.wait` and `await using`.
   - `newSession` controls the size, environment and directory.
   - Can `spawn({ from: pane, placement: "window" })` inherit the session's
     size? If it can, use `spawn`.
3. **Extended keys.** OpenTUI can use the kitty keyboard protocol. Should
   tests set tmux `extended-keys always` (and `extended-keys-format csi-u`) so
   that `Shift+Enter` and `Ctrl+Enter` reach the app? This changes how the
   app parses input, so it has to match what real users' terminals do.
4. **Character widths.** tmux and OpenTUI can disagree on emoji and ambiguous
   widths, and that shows up as snapshot drift. Do we pin `LANG` and avoid
   emoji in fixtures, or snapshot with a width check?
5. **`test.concurrent` and snapshot counters.** Do snapshot names stay stable
   when tests in one file run concurrently? This is not verified.
6. **`boxTitled()` locator.** Is a border heuristic worth it, or do apps emit
   stable text anchors?
7. **Upstream libtmux changes.** We could ask for a bracketed-paste flag on
   `Pane.pasteBuffer`, and for a `waitForText` variant that takes a predicate
   over the whole screen, which would remove our own Waiter loop.
8. **Where it lives.** This repo (shared with opentui-app) or its own repo? A
   generic TUI tool may deserve its own.
9. **Perf in CI.** Shared runners are noisy. Do we fail on a budget, or only
   report the trend?

## Phased plan

0. **Spike (mostly done by this design's probes).** The example app has been
   launched on a private socket. We waited on its text, sent keys, captured
   with and without SGR, resized a detached window, and timed latency with
   control-mode events.
1. **MVP** (`packages/tui-test`):
   - `defineTui` and the test wrapper.
   - A server per test, the startup sweep, and the pinned environment.
   - `press`, `type`, `paste`, `resize`.
   - `Screen`, plus the `getByText`, `row` and `region` locators.
   - The Waiter.
   - The matchers `toContainText`, `toHaveText`, `toBeVisible`,
     `toHaveCount`, `toMatchScreenSnapshot` (stability and masks).
   - The `screen.txt`, `screen.ansi` and `trace.json` failure artifacts.
   - E2E tests for `apps/example`, and a `test:e2e` script.
2. **Diagnostics and adoption.**
   - `recording.cast`, `app.log`, and the `KEEP`, `HEADED` and `SLOWMO`
     modes.
   - Style-aware locators and matchers, and `toHaveCursorAt`.
   - Adopt it in ghdash (fixture mode) and in aug (demo plus fake-claude,
     with nested-tmux assertions). Retire aug's ad-hoc `until()` loops.
3. **Perf.**
   - Black-box timers and `perfTest` with baselines.
   - The profiling flags, and automatic profiling of a test that breaks its
     budget.
   - The `TUITEST_PERF` probe and `perf.mark` in `@andycmaj/opentui-app`.
   - `app.perf` matchers, and RSS sampling for leak tests.
4. **Extras.**
   - An HTML report from junit plus the artifacts.
   - A `testRender` backend behind the same API.
   - The OpenTelemetry adapter (`TRACEPARENT` and an in-process OTLP
     receiver).
   - Mouse input.
