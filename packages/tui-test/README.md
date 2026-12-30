# @andycmaj/tui-test

Playwright-style end-to-end tests for terminal UIs. Each test starts the real
app in its own private tmux server (driven through
[libtmux](https://github.com/libtmux/libtmux-ts)), and assertions wait for the
screen instead of sleeping. Tests are ordinary `bun test` files.

Design and roadmap: [`docs/tui-test-design.md`](https://github.com/andycmaj/opentui-app/blob/main/docs/tui-test-design.md).

## Install

tui-test is in beta. Its releases go to the `beta` dist-tag on npm, so name
the tag when you install it:

```sh
bun add -d @andycmaj/tui-test@beta
```

You also need tmux 3.8 or newer on the `PATH` of the machine that runs the
tests. The package ships TypeScript source, so run the tests with Bun. Inside
the opentui-app repo, apps use `"@andycmaj/tui-test": "workspace:*"` instead.

```ts
import { expect } from "bun:test";
import { defineTui, opentuiApp } from "@andycmaj/tui-test";

const { test } = defineTui({
  app: opentuiApp({ cwd: `${import.meta.dir}/..` }),
  size: { cols: 100, rows: 30 },
});

test("j moves the cursor", async ({ term }) => {
  await expect(term.getByText("▸ ✓ Wire up the keymap")).toBeVisible();
  await term.press("j");
  await expect(term.getByText("▸ ◐ Adopt the theme system")).toBeVisible();
  await expect(term).toMatchScreenSnapshot({ mask: [/\d+m ago/] });
});
```

## API

`defineTui(options)` returns a `test` (with `.only`, `.skip`, `.todo`,
`.concurrent`, `.if`, `.skipIf`) whose body receives
`{ term, app, server, preset }`. The default per-test timeout is 30s
(`testTimeout`). Assertions keep re-checking for 5s (`within`). The body must
finish a little before the test timeout, so a hung step still leaves
artifacts.

- Apps: `opentuiApp({ cwd, entry?, env?, unsetEnv?, bunArgs? })`, `commandApp(argv | line, { cwd?, env?, unsetEnv? })`.
  The app inherits the test process's environment, less `NO_COLOR`,
  `FORCE_COLOR` and terminal markers such as `TERM_PROGRAM` and
  `GHOSTTY_RESOURCES_DIR` (`UNSET_BY_DEFAULT`). `unsetEnv` removes more, such
  as variables that would point it at real data. A variable set in `env`
  always wins. The app also gets a private `TMUX_TMPDIR`, so a tmux server it
  starts (even `tmux -L name`) belongs to the test and is killed with it.
- Test presets: `presets: [{ name, env?, unsetEnv?, tmuxOptions?, size? }]` runs
  each test once per preset, named `<test> [<preset>]`, with snapshots
  kept per preset. Use it for a real time zone
  (`env: { TZ: "America/New_York" }`) or the kitty keyboard protocol
  (`tmuxOptions: { "extended-keys": "always" }`).
- Input: `term.press("Control+c" | "ArrowDown" | "j", { times? })` (Shift
  works on letters only: press `"!"`, not `"Shift+1"`),
  `term.type(text, { delayMs? })`, `term.paste(text)` (bracketed, any size),
  `term.resize({ cols, rows })`, `term.exited()`.
- Locators (lazy, re-run on every capture): `term.getByText(string | RegExp)`,
  `term.getByStyle({ fg?, bg?, bold?, inverse?, ... })` (runs of adjacent
  cells in that style; colors are `"#rrggbb"`, a palette index, or `"default"`),
  `term.row(n)` (negative from the bottom), `term.region({ top, left, width, height })`,
  chained (`term.region({ left: 44 }).getByText("x")`), `.nth()`, `.first()`, `.last()`.
- Matchers on `term` or its locators wait up to `within`; `.not` waits for
  the opposite. On a `Screen` (`await term.screen()`) or its locators they
  check once. A check with nothing to judge (no match, blank cells) fails
  both ways. Always `await`:
  `toContainText`, `toHaveText`, `toBeVisible`, `toHaveCount`,
  `toHaveStyle(spec)` (every cell of every match), `toHaveCursorAt({ row, col, visible? })`
  (on `term`), `toMatchScreenSnapshot({ mask?, name?, styles? })` (waits for a
  stable screen, then uses bun's snapshot store, so `-u` works; `styles: true`
  adds each row's styled runs, so a lost highlight fails too). Quiet counts
  from the last input too, but an app slower than 50ms to react can still
  show the old screen: assert on the new content first.
- Reading directly: `term.screen()` (text and styles from one capture),
  `term.cursor()`, `term.waitFor(screen => value | undefined)`.

## Debugging a failure

A failing test writes `test-results/<file>/<test>/`:

- `screen.txt`: the last screen with row and column rulers.
- `screen.ansi`: the same with colors; `cat` it.
- `recording.cast`: the whole run, with the keys the test sent in a caption
  row below the app's screen. See "Replaying a recording".
- `trace.json`: actions, assertions, every distinct screen, every tmux call.
- `app.log`: the app's stderr. `error.txt`: the failure.

The error message names that directory and shows the last screen.

Environment switches: `TUITEST_HEADED=1` (watch each test in a split next
to your tmux pane, slowed to 300ms per action; outside tmux it prints the
attach command; keys typed there reach the app),
`TUITEST_TRACE=on|off|retain-on-failure`,
`TUITEST_KEEP=1` (leave the tmux server up after a failure and print the
`tmux -S … attach` line), `TUITEST_SLOWMO=<ms>` (pause after each action).

### Replaying a recording

Run `asciinema play recording.cast` in a terminal with at least one row more
than the test's screen. The last row shows each `press`, `type` and `paste`
when the test sent it. The newest one is highlighted. Text longer than 40
characters is cut.

Each input is also a marker. To stop at every input, run
`asciinema play --pause-on-markers recording.cast` and press Space to go on.
To make a GIF, run `agg recording.cast recording.gif`.

A test sends keys faster than a person can read them. To record a slower run
of a test that passes, set `TUITEST_TRACE=on TUITEST_SLOWMO=600`.

If you stop the replay before its end, run `reset`. The recording limits
scrolling to the app's rows until it ends.
