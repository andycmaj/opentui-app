// The framework against real tmux, with small shell programs as the app.

import { describe, expect, test as plainTest } from "bun:test";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { commandApp, defineTui, launch } from "../src";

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

  test("resize reaches the app", async ({ term }) => {
    await term.resize({ cols: 30, rows: 5 });
    await term.type("x");
    await term.press("Enter");
    await expect(term.row(-1)).toHaveText("");
    expect((await term.screen()).rows).toBe(5);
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

describe("failure artifacts", () => {
  const { test } = defineTui({ app: sh("exec sleep 30") });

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
        height: 6,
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
    } finally {
      rmSync(out, { recursive: true, force: true });
    }
  });
});
