// The framework against real tmux, with small shell programs as the app.

import { describe, expect, test as plainTest } from "bun:test";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { commandApp, defineTui, launch, sweepStaleServers } from "../src";

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

const sh = (script: string) => commandApp(["sh", "-c", script]);

describe("waiting", () => {
  const { test } = defineTui({
    app: sh(
      "sleep 0.3; echo 'late line'; sleep 0.3; printf '\\033[2J\\033[H'; echo 'cleared'; exec sleep 30",
    ),
    size: { cols: 40, rows: 6 },
  });

  test("assertions wait for output instead of sleeping", async ({ term }) => {
    await expect(term).toContainText("late line");
    await expect(term).not.toContainText("late line");
    await expect(term.row(0)).toHaveText("cleared");
  });
});

describe("input", () => {
  const { test } = defineTui({
    app: sh(`while IFS= read -r l; do echo "got:$l"; done`),
    size: { cols: 40, rows: 8 },
  });

  test("type, press, paste", async ({ term }) => {
    await term.type("a;b ?");
    await term.press("Enter");
    await expect(term.getByText("got:a;b ?")).toBeVisible();

    await term.paste("from the clipboard");
    await term.press("Enter");
    await expect(term.getByText(/got:from/)).toHaveCount(1);
    await expect(term.getByText(/^got:/)).toHaveCount(2);
  });

  test("Control+d ends the app and the last screen stays readable", async ({
    term,
  }) => {
    await term.type("bye");
    await term.press("Enter");
    await term.press("Control+d");
    expect(await term.exited()).toEqual({ exitCode: 0, signalCode: null });
    await expect(term).toContainText("got:bye");
  });

  test("an empty paste sends nothing; a large one goes through stdin", async ({
    term,
  }) => {
    await term.paste("");
    // 20 KB: over tmux's ~16 KB command cap, which set-buffer hits. Short
    // lines, because a tty in canonical mode drops a line over 1 KB.
    await term.paste(`${"x".repeat(99)}\n`.repeat(200) + "end");
    await term.press("Enter");
    await expect(term).toContainText("got:end");
  });

  test("a snapshot right after input shows the input's effect", async ({
    term,
  }) => {
    // Quiet for longer than the snapshot's quiet window before the input.
    await term.waitForIdle({ quietMs: 150 });
    await term.type("now");
    await term.press("Enter");
    await expect(term).toMatchScreenSnapshot();
  });
});

describe("resize", () => {
  const { test } = defineTui({
    app: sh(`while IFS= read -r l; do echo "size=$(stty size)"; done`),
    size: { cols: 40, rows: 8 },
  });

  test("resize reaches the app", async ({ term }) => {
    await term.resize({ cols: 30, rows: 5 });
    await term.press("Enter");
    // From the app's own tty, not from the size the test asked for.
    await expect(term).toContainText("size=5 30");
  });
});

describe("a Screen checks once", () => {
  const { test } = defineTui({
    app: sh(String.raw`printf '[1mbold[0m plain
'; exec sleep 30`),
    size: { cols: 30, rows: 4 },
  });

  test("matchers on a captured screen hold without waiting", async ({
    term,
  }) => {
    await expect(term).toContainText("plain");
    const screen = await term.screen();
    await expect(screen).toContainText("bold plain");
    await expect(screen.getByText("bold")).toHaveStyle({ bold: true });
    await expect(screen.row(99)).not.toBeVisible();
    await expect(screen.region({ top: 0, height: 1 })).toHaveText("bold plain");
  });
});

describe("snapshots", () => {
  const { test } = defineTui({
    app: sh(`echo 'built 12ms ago'; echo '┌──┐'; echo '└──┘'; exec sleep 30`),
    size: { cols: 20, rows: 4 },
  });

  test("a stable, masked screen", async ({ term }) => {
    await expect(term).toContainText("└──┘");
    await expect(term).toMatchScreenSnapshot({ mask: [/\d+ms/] });
  });
});

describe("styles and cursor", () => {
  const { test } = defineTui({
    app: sh(
      String.raw`printf '\033[1;31mERR\033[0m ok\n\033[7m sel \033[0m\n\033[38;2;250;178;131mpeach\033[0m\n> '; IFS= read -r l; printf '\033[?25l'; exec sleep 30`,
    ),
    size: { cols: 30, rows: 6 },
  });

  test("getByStyle finds highlighted runs; toHaveStyle checks every cell", async ({
    term,
  }) => {
    await expect(term.getByStyle({ inverse: true })).toHaveText("sel");
    await expect(term.getByText("ERR")).toHaveStyle({ fg: 1, bold: true });
    await expect(term.getByText("ok")).not.toHaveStyle({ bold: true });
    await expect(term.getByText("peach")).toHaveStyle({ fg: "#FAB283" });
  });

  test("the cursor follows input and can be hidden", async ({ term }) => {
    await expect(term).toHaveCursorAt({ row: 3, col: 2, visible: true });
    await term.type("hi");
    await expect(term).toHaveCursorAt({ row: 3, col: 4 });
    await term.press("Enter");
    await expect(term).toHaveCursorAt({ row: 4, col: 0, visible: false });
  });

  test("a snapshot can include the style layer", async ({ term }) => {
    await expect(term).toContainText(">");
    await expect(term.region({ height: 3 })).toMatchScreenSnapshot({
      styles: true,
    });
  });
});

describe("the app's environment", () => {
  plainTest(
    "a tmux server the app starts is private to the test and dies with it",
    async () => {
      const app = await launch({
        app: sh(
          `tmux -L nested -f /dev/null new-session -d -s x 'sleep 300'; tmux -L nested display -p 'nested=#{socket_path} #{pid}'; exec sleep 30`,
        ),
        size: { cols: 120, rows: 5 },
      });
      let pid = 0;
      try {
        const found = await app.term.waitFor(
          (s) => s.findText(/nested=\S+ \d+/)[0],
        );
        const [path = "", pidText = "0"] = (found.value?.text ?? "")
          .slice("nested=".length)
          .split(" ");
        pid = Number(pidText);
        // tmux reports the real path (/private/var on macOS).
        expect(path.startsWith(realpathSync(app.dir))).toBe(true);
        expect(isAlive(pid)).toBe(true);
      } finally {
        await app.close();
      }
      expect(isAlive(pid)).toBe(false);
    },
  );

  plainTest(
    "env wins over unsetEnv; NO_COLOR and terminal markers are dropped",
    async () => {
      const saved = {
        NO_COLOR: process.env.NO_COLOR,
        TERM_PROGRAM: process.env.TERM_PROGRAM,
      };
      process.env.NO_COLOR = "1";
      process.env.TERM_PROGRAM = "ghostty";
      try {
        const app = await launch({
          app: commandApp(
            [
              "sh",
              "-c",
              'echo "set=${TUITEST_SET:-gone} nc=${NO_COLOR:-gone} tp=${TERM_PROGRAM:-gone}"; echo "ek=$(tmux show-options -gv extended-keys)"; exec sleep 30',
            ],
            { unsetEnv: ["TUITEST_SET"] },
          ),
          env: { TUITEST_SET: "kept" },
          tmuxOptions: { "extended-keys": "always" },
        });
        try {
          await expect(app.term).toContainText("set=kept nc=gone tp=gone");
          await expect(app.term).toContainText("ek=always");
        } finally {
          await app.close();
        }
      } finally {
        for (const [k, v] of Object.entries(saved)) {
          if (v === undefined) delete process.env[k];
          else process.env[k] = v;
        }
      }
    },
  );

  plainTest("the startup sweep skips a directory it cannot remove", () => {
    // A dead run's directory in a parent we may not write to, like another
    // user's directory in a shared /tmp.
    const base = mkdtempSync(join(tmpdir(), "tui-test-sweep-"));
    const locked = join(base, "locked");
    mkdirSync(join(locked, "tt-99999999-stale"), { recursive: true });
    chmodSync(locked, 0o555);
    try {
      expect(() => sweepStaleServers(locked)).not.toThrow();
      expect(existsSync(join(locked, "tt-99999999-stale"))).toBe(true);
    } finally {
      chmodSync(locked, 0o755);
      rmSync(base, { recursive: true, force: true });
    }
  });

  plainTest("unsetEnv removes what the app would inherit", async () => {
    process.env.TUITEST_INHERITED = "leaked";
    try {
      const app = await launch({
        app: commandApp(
          ["sh", "-c", 'echo "kept=${TUITEST_INHERITED:-gone}"; exec sleep 30'],
          {
            unsetEnv: ["TUITEST_INHERITED"],
          },
        ),
      });
      try {
        await expect(app.term).toContainText("kept=gone");
      } finally {
        await app.close();
      }
    } finally {
      delete process.env.TUITEST_INHERITED;
    }
  });
});

describe("presets", () => {
  const { test } = defineTui({
    app: sh(`echo "tz=$(date +%Z)"; exec sleep 30`),
    size: { cols: 30, rows: 3 },
    presets: [
      { name: "utc" },
      { name: "new-york", env: { TZ: "America/New_York" } },
    ],
  });

  test("each test runs once per preset", async ({ term, preset }) => {
    expect(preset).toBeDefined();
    await expect(term).toContainText(
      preset?.name === "new-york" ? /tz=E[SD]T/ : "tz=UTC",
    );
  });
});

describe("failure artifacts", () => {
  const { test } = defineTui({ app: sh("exec sleep 30") });

  test("assertions with nothing to judge fail both ways; a Screen does not wait", async () => {
    const out = mkdtempSync(join(tmpdir(), "tui-test-matchers-"));
    try {
      const run = Bun.spawnSync(
        [process.execPath, "test", "./test/fixtures/matchers.fixture.ts"],
        {
          cwd: join(import.meta.dir, ".."),
          env: { ...process.env, TUITEST_FIXTURE_OUT: out },
        },
      );
      const output = run.stderr.toString() + run.stdout.toString();
      expect(output).toContain("(fail) toHaveStyle on a blank row");
      expect(output).toContain("Received: 1 matches with no drawn cells");
      expect(output).toContain("(fail) not.toHaveStyle before the text exists");
      expect(output).toContain("Received: no matches");
      expect(output).toContain("(fail) a Screen does not wait");
      expect(output).toContain("Checked once (a Screen does not wait)");
      expect(output).toContain(" 0 pass");
    } finally {
      rmSync(out, { recursive: true, force: true });
    }
  });

  test("a failing test writes its screen, trace, recording and app log", async () => {
    const out = mkdtempSync(join(tmpdir(), "tui-test-artifacts-"));
    try {
      const run = Bun.spawnSync(
        [process.execPath, "test", "./test/fixtures/failing.fixture.ts"],
        {
          cwd: join(import.meta.dir, ".."),
          env: { ...process.env, TUITEST_FIXTURE_OUT: out },
        },
      );
      const output = run.stderr.toString() + run.stdout.toString();
      expect(run.exitCode).not.toBe(0);
      expect(output).toContain('Expected screen to contain text "goodbye"');
      expect(output).toContain("Waited 300ms");
      expect(output).toContain("Last screen:");
      expect(output).toContain("Artifacts:");

      const [fileDir] = readdirSync(out);
      if (fileDir === undefined)
        throw new Error(`no artifacts in ${out}\n${output}`);
      const dir = join(out, fileDir, "fails-waiting-for-text-that-never-comes");
      for (const name of [
        "screen.txt",
        "screen.ansi",
        "recording.cast",
        "trace.json",
        "error.txt",
        "app.log",
      ]) {
        expect(existsSync(join(dir, name))).toBe(true);
      }
      expect(readFileSync(join(dir, "screen.txt"), "utf8")).toContain(
        "hello from the app",
      );
      expect(readFileSync(join(dir, "app.log"), "utf8")).toContain("to stderr");
      const cast = readFileSync(join(dir, "recording.cast"), "utf8").split(
        "\n",
      );
      expect(JSON.parse(cast[0] ?? "{}")).toMatchObject({
        version: 2,
        width: 40,
        // The app's 6 rows and the caption row.
        height: 7,
      });
      const trace: unknown = JSON.parse(
        readFileSync(join(dir, "trace.json"), "utf8"),
      );
      if (!Array.isArray(trace)) throw new Error("trace.json is not an array");
      const kinds = new Set(
        trace.map((e: unknown) =>
          typeof e === "object" && e !== null && "kind" in e
            ? e.kind
            : undefined,
        ),
      );
      for (const kind of ["action", "assert", "screen", "tmux"])
        expect(kinds.has(kind)).toBe(true);

      // Two tests named alike, in different describe blocks.
      for (const name of ["same-name", "same-name-2"]) {
        expect(
          readFileSync(join(out, fileDir, name, "error.txt"), "utf8"),
        ).toContain(name === "same-name" ? '"first"' : '"second"');
      }

      // A hung body: failed by its own deadline, artifacts written, and the
      // recording starts at the launch size and then resizes.
      const hung = join(out, fileDir, "hangs-after-a-resize");
      expect(readFileSync(join(hung, "error.txt"), "utf8")).toContain(
        "did not finish within 1500ms",
      );
      const hungCast = readFileSync(join(hung, "recording.cast"), "utf8")
        .trim()
        .split("\n")
        .map((line): unknown => JSON.parse(line));
      expect(hungCast[0]).toMatchObject({ width: 40, height: 7 });
      expect(hungCast.slice(1)).toContainEqual([
        expect.any(Number),
        "r",
        "30x5",
      ]);
    } finally {
      rmSync(out, { recursive: true, force: true });
    }
  });
});
