// Start an app under its own private tmux server and tear it all down after.
//
// One server per test, on a socket in a fresh temp directory: tests cannot see
// each other, nothing touches the owner's tmux, and cleanup is one
// `kill-server`. The app starts only after the control-mode connection is up,
// so its very first frame is in the recording.

import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Server, type ConnectedServer } from "libtmux";
import { Terminal, type Size } from "./terminal";
import { Trace } from "./trace";

export interface AppSpec {
  // A shell command line, or an argv that is quoted for you.
  readonly command: string | readonly string[];
  readonly cwd?: string;
  readonly env?: Readonly<Record<string, string>>;
  // Variables to remove from what the app inherits from the test process,
  // e.g. ones that point a real app at real data.
  readonly unsetEnv?: readonly string[];
}

export interface LaunchOptions {
  readonly app: AppSpec;
  readonly size?: Size;
  readonly env?: Readonly<Record<string, string>>;
  readonly unsetEnv?: readonly string[];
  // tmux options for the test's server, e.g. { "extended-keys": "always" }.
  readonly tmuxOptions?: Readonly<Record<string, string>>;
  // How long waits and assertions keep re-checking, in ms. Default 5000.
  readonly within?: number;
  readonly slowMo?: number;
  // Open a view of the test's terminal: a split next to the current
  // tmux pane when running inside tmux, otherwise an attach command on stderr.
  readonly headed?: boolean;
}

// Output that depends on the machine running the test is pinned here.
// Locale decides character widths; TZ decides rendered times.
const PINNED_ENV: Readonly<Record<string, string>> = {
  LANG: "en_US.UTF-8",
  LC_ALL: "en_US.UTF-8",
  TZ: "UTC",
  COLORTERM: "truecolor",
};

// Inherited variables that make output depend on where the test runs:
// NO_COLOR strips the styles assertions check, and the terminal markers decide
// which glyphs an app draws (opentui-app picks its modal corners from them).
// Removed unless the suite sets them in `env`.
export const UNSET_BY_DEFAULT: readonly string[] = [
  "NO_COLOR",
  "FORCE_COLOR",
  "TERM_PROGRAM",
  "TERM_PROGRAM_VERSION",
  "GHOSTTY_RESOURCES_DIR",
  "GHOSTTY_BIN_DIR",
  "KITTY_WINDOW_ID",
  "KITTY_PID",
  "WEZTERM_PANE",
  "WEZTERM_EXECUTABLE",
  "ITERM_SESSION_ID",
  "TERMINAL_EMULATOR",
];

const DIR_PREFIX = "tt-";
const CLOSE_WAIT_MS = 250;

export function shellQuote(arg: string): string {
  return /^[\w@%+=:,./-]+$/.test(arg)
    ? arg
    : `'${arg.replaceAll("'", `'\\''`)}'`;
}

function commandLine(command: string | readonly string[]): string {
  return typeof command === "string"
    ? command
    : command.map(shellQuote).join(" ");
}

// The app gets its own TMUX_TMPDIR, so a tmux server it starts on a named
// socket (`tmux -L name`) is private to the test instead of shared machine-wide.
// Those servers are killed with the test's own.
const NESTED_TMUX_DIR = "t";

function nestedSockets(dir: string): string[] {
  const root = join(dir, NESTED_TMUX_DIR);
  let uidDirs: string[];
  try {
    uidDirs = readdirSync(root).filter((d) => d.startsWith("tmux-"));
  } catch {
    return [];
  }
  return uidDirs.flatMap((uidDir) => {
    try {
      return readdirSync(join(root, uidDir)).map((s) => join(root, uidDir, s));
    } catch {
      return [];
    }
  });
}

// Asks each nested server to exit and returns the pids that were running.
function stopNestedServers(dir: string): number[] {
  const pids: number[] = [];
  for (const socket of nestedSockets(dir)) {
    const shown = spawnSync(
      "tmux",
      ["-S", socket, "display-message", "-p", "#{pid}"],
      { encoding: "utf8" },
    );
    const pid = Number(shown.stdout?.trim());
    if (shown.status === 0 && Number.isInteger(pid) && pid > 0) pids.push(pid);
    spawnSync("tmux", ["-S", socket, "kill-server"], { stdio: "ignore" });
  }
  return pids;
}

const NESTED_EXIT_WAIT_MS = 2_000;

// `kill-server` returns once the server has the command, before its process
// is gone; under load the process outlives the test by a few milliseconds.
// Wait for it, and SIGKILL one that does not exit.
export async function killNestedServers(dir: string): Promise<void> {
  let pids = stopNestedServers(dir);
  const deadline = Date.now() + NESTED_EXIT_WAIT_MS;
  while (pids.length > 0 && Date.now() < deadline) {
    await Bun.sleep(10);
    pids = pids.filter(pidAlive);
  }
  for (const pid of pids) {
    try {
      process.kill(pid, "SIGKILL");
    } catch {
      // Already gone.
    }
  }
}

function unsetPrefix(names: readonly string[]): string {
  for (const name of names) {
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) {
      throw new TypeError(`unsetEnv: "${name}" is not a variable name`);
    }
  }
  return names.length === 0 ? "" : `unset ${names.join(" ")}; `;
}

function pidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // EPERM: alive, owned by someone else.
    return error instanceof Error && "code" in error && error.code === "EPERM";
  }
}

let swept = false;

// A test process that crashed left its tmux server running: tmux daemonizes,
// so `bun test --no-orphans` cannot reach it. The pid in the directory name
// says whose it was.
export function sweepStaleServers(dir: string = tmpdir()): number {
  let killed = 0;
  let entries: string[];
  try {
    entries = readdirSync(dir);
  } catch {
    return 0;
  }
  const uid = process.getuid?.();
  for (const entry of entries) {
    const match = /^tt-(\d+)-/.exec(entry);
    if (!match || pidAlive(Number(match[1]))) continue;
    const path = join(dir, entry);
    // On a shared /tmp another user's directory matches too; it is theirs
    // to clean, and removing it would fail anyway.
    try {
      if (uid !== undefined && statSync(path).uid !== uid) continue;
      spawnSync("tmux", ["-S", join(path, "s"), "kill-server"], {
        stdio: "ignore",
      });
      stopNestedServers(path);
      rmSync(path, { recursive: true, force: true });
      killed++;
    } catch {
      // Gone already, or not ours to remove: neither should stop a launch.
    }
  }
  return killed;
}

// A second client on the test's server, so a person can watch. It exits,
// and its split closes, when the test kills the server.
//
// Not read-only: with a read-only client attached, tmux 3.8 refuses
// `send-keys` from the command line ("client is read-only"), which is how
// the test types. `ignore-size` keeps the viewer from resizing the app. Keys
// typed into the viewer reach the app, which helps with TUITEST_KEEP.
export function openViewer(socketPath: string): void {
  const attach = [
    "env",
    "-u",
    "TMUX",
    "tmux",
    "-S",
    socketPath,
    "attach",
    "-f",
    "ignore-size",
    "-t",
    "tui",
  ];
  const line = attach.map(shellQuote).join(" ");
  const here = process.env.TMUX_PANE;
  if (process.env.TMUX !== undefined && here !== undefined) {
    const split = spawnSync(
      "tmux",
      ["split-window", "-h", "-d", "-t", here, line],
      { stdio: "ignore" },
    );
    if (split.status === 0) return;
  }
  console.error(`tui-test: watch this test with: ${line}`);
}

export class TuiApp implements AsyncDisposable {
  private closed = false;

  constructor(
    readonly term: Terminal,
    readonly server: Server,
    readonly dir: string,
    readonly logPath: string,
    private readonly live: ConnectedServer,
    private readonly pump: Promise<void>,
  ) {}

  get trace(): Trace {
    return this.term.trace;
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    await this.server.kill().catch(() => {});
    // libtmux's close waits for the control client's pipes to report closed,
    // up to 2x its 2s grace period, and now and then they don't report for
    // the whole wait even after the server is gone (seen ~1 run in 5). The
    // client is killed either way; a test should not wait 4s for the event.
    await Promise.race([
      this.live.close().catch(() => {}),
      Bun.sleep(CLOSE_WAIT_MS),
    ]);
    await Promise.race([this.pump.catch(() => {}), Bun.sleep(CLOSE_WAIT_MS)]);
    await killNestedServers(this.dir);
    rmSync(this.dir, { recursive: true, force: true });
  }

  async [Symbol.asyncDispose](): Promise<void> {
    await this.close();
  }
}

export async function launch(options: LaunchOptions): Promise<TuiApp> {
  if (!swept) {
    swept = true;
    sweepStaleServers();
  }
  const size = options.size ?? { cols: 100, rows: 30 };
  const trace = new Trace(size);
  // Short on purpose: macOS caps a socket path at 104 bytes.
  const dir = mkdtempSync(join(tmpdir(), `${DIR_PREFIX}${process.pid}-`));
  const logPath = join(dir, "app.log");
  const server = new Server({
    socketPath: join(dir, "s"),
    configFile: "/dev/null",
    onInvocation: (report) => trace.tmux(report),
  });

  let live: ConnectedServer | undefined;
  try {
    // A placeholder holds the pane until the observer is attached; the app
    // replaces it below.
    const session = await server.newSession({
      name: "tui",
      width: size.cols,
      height: size.rows,
      shellCommand: "exec sleep 2147483647",
    });
    await server.setOption("escape-time", "0");
    await server.setOption("default-shell", "/bin/sh");
    await server.cmd("set-option", ["-g", "remain-on-exit", "on"]);
    // The size is the test's, not a client's: a headed viewer or the
    // control-mode observer attaching must never resize the app.
    await server.cmd("set-option", ["-g", "window-size", "manual"]);
    for (const [name, value] of Object.entries(options.tmuxOptions ?? {}))
      await server.cmd("set-option", ["-g", name, value]);

    const window = session.activeWindow;
    const pane = session.activePane;
    if (!window || !pane)
      throw new Error("tmux created a session with no pane");

    const term = new Terminal(
      server,
      window,
      pane,
      size,
      trace,
      options.within ?? 5_000,
      options.slowMo,
    );

    if (options.headed === true) openViewer(join(dir, "s"));

    live = await server.connect({ target: session.id });
    const events = live.subscribe();
    const pump = (async () => {
      for await (const event of events) {
        if (event.kind === "output" && event.paneId === pane.id)
          term.notifyOutput(event.data);
      }
    })();

    const { app } = options;
    const nestedTmux = join(dir, NESTED_TMUX_DIR);
    mkdirSync(nestedTmux);
    const env = {
      ...PINNED_ENV,
      TMUX_TMPDIR: nestedTmux,
      ...app.env,
      ...options.env,
    };
    // `unset` runs in the pane's shell after tmux applied `env`, so a name in
    // both would end up unset: what the test sets wins.
    const unset = unsetPrefix(
      [
        ...new Set([
          ...UNSET_BY_DEFAULT,
          ...(app.unsetEnv ?? []),
          ...(options.unsetEnv ?? []),
        ]),
      ].filter((name) => !(name in env)),
    );
    // Redirect the shell's stderr first so it covers every command in a
    // compound command line, not just the last one.
    const line = `exec 2>>${shellQuote(logPath)}; ${unset}${commandLine(app.command)}`;
    await pane.respawn(line, {
      kill: true,
      environment: env,
      ...(app.cwd === undefined ? {} : { startDirectory: app.cwd }),
    });

    return new TuiApp(term, server, dir, logPath, live, pump);
  } catch (error) {
    await server.kill().catch(() => {});
    await live?.close().catch(() => {});
    await killNestedServers(dir);
    rmSync(dir, { recursive: true, force: true });
    throw error;
  }
}
