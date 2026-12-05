import { afterEach, describe, expect, test } from "bun:test";
import type { JSX } from "solid-js";
import { testRender } from "@opentui/solid";
import type { InputRenderable, Renderable } from "@opentui/core";
import { ThemeProvider } from "../theme";
import { FocusProvider, useFocus } from "../context/focus";
import { Pane } from "../components/pane";
import { BaseCommands } from "./commands";
import { KeymapProvider, useKeymap, type AppKeymap } from "./keymap-context";
import { navBindings, type KeymapTable } from "./keymap";
import { reachableBindings } from "./keymap-utils";
import { useScope } from "./use-scope";
import { WhichKey } from "../components/which-key";

const table: KeymapTable = {
  app: [
    { key: "g,r", cmd: "goto.rail", desc: "go to the rail" },
    { key: "g,i", cmd: "goto.inbox", desc: "go to the inbox" },
    { key: "F", cmd: "filter.started", desc: "started only" },
    { key: "x", cmd: "clear", desc: "clear" },
    { key: "x,a", cmd: "archive", desc: "archive" },
    { key: "ctrl+\\", cmd: "detach", desc: "detach" },
  ],
  list: [
    ...navBindings(),
    { key: "k,j", cmd: "escape.rail", desc: "leave", escape: true },
  ],
};

interface Harness {
  log: string[];
  keymap: AppKeymap;
  focus: ReturnType<typeof useFocus>;
  list: () => Renderable | undefined;
  input: () => InputRenderable | undefined;
}

function Shell(props: { harness: (h: Harness) => void }) {
  const log: string[] = [];
  const focus = useFocus();
  let layout: Renderable | undefined;
  let list: Renderable | undefined;
  let input: InputRenderable | undefined;
  const record = (name: string) => () => log.push(name);
  useScope(
    "app",
    {
      "goto.rail": record("goto.rail"),
      "goto.inbox": record("goto.inbox"),
      "filter.started": record("filter.started"),
      clear: record("clear"),
      archive: record("archive"),
      detach: record("detach"),
    },
    { target: () => layout },
  );
  useScope(
    "list",
    {
      [BaseCommands.NAV_DOWN]: record("down"),
      [BaseCommands.NAV_UP]: record("up"),
      "escape.rail": record("escape.rail"),
    },
    { target: () => list },
  );
  props.harness({
    log,
    keymap: useKeymap(),
    focus,
    list: () => list,
    input: () => input,
  });
  return (
    <box ref={(r: Renderable) => (layout = r)} flexDirection="row">
      <Pane name="list" variant="sidebar" ref={(r) => (list = r)}>
        <text>list</text>
      </Pane>
      <Pane name="box" variant="content">
        <input ref={(r: InputRenderable) => (input = r)} />
      </Pane>
      <WhichKey bottom={0} />
    </box>
  );
}

let destroy: (() => void) | undefined;
afterEach(() => destroy?.());

async function setup() {
  let harness: Harness | undefined;
  const Root = (): JSX.Element => (
    <ThemeProvider>
      <FocusProvider panes={["list", "box"]}>
        <KeymapProvider
          keymap={table}
          groups={{ g: "go to" }}
          timing={{ sequenceMs: 60, whichKeyMs: 40 }}
        >
          <Shell harness={(h) => (harness = h)} />
        </KeymapProvider>
      </FocusProvider>
    </ThemeProvider>
  );
  const t = await testRender(Root, { width: 80, height: 20 });
  destroy = () => t.renderer.destroy();
  await t.renderOnce();
  const settle = async (ms = 20) => {
    await new Promise((r) => setTimeout(r, ms));
    await t.renderOnce();
  };
  const press = async (
    key: string,
    mods?: { shift?: boolean; ctrl?: boolean },
  ) => {
    t.mockInput.pressKey(key, mods);
    await settle();
  };
  await settle();
  return { h: harness!, t, press, settle };
}

describe("key sequences", () => {
  test("a sequence runs on its last key, and its first key alone does nothing", async () => {
    const { h, press } = await setup();
    await press("g");
    expect(h.log).toEqual([]);
    expect(h.keymap.hasPendingSequence()).toBe(true);
    await press("i");
    expect(h.log).toEqual(["goto.inbox"]);
    expect(h.keymap.hasPendingSequence()).toBe(false);
  });

  test("escape gives up a pending sequence and backspace steps back", async () => {
    const { h, press } = await setup();
    await press("g");
    await press("ESCAPE");
    expect(h.keymap.hasPendingSequence()).toBe(false);
    await press("r");
    expect(h.log).toEqual([]);

    await press("g");
    await press("BACKSPACE");
    expect(h.keymap.hasPendingSequence()).toBe(false);
  });

  test("an upper-case letter is the shifted key", async () => {
    const { h, press } = await setup();
    await press("f");
    expect(h.log).toEqual([]);
    await press("f", { shift: true });
    expect(h.log).toEqual(["filter.started"]);
  });

  test("a key that is a command and a prefix runs its command once the window passes", async () => {
    const { h, press, settle } = await setup();
    await press("x");
    await press("a");
    expect(h.log).toEqual(["archive"]);
    await press("x");
    await settle(120);
    expect(h.log).toEqual(["archive", "clear"]);
  });

  test("a chord runs from a focused text input; a sequence's first letter types", async () => {
    const { h, t, press, settle } = await setup();
    h.focus.setActivePane("box");
    h.input()?.focus();
    await settle();
    await t.mockInput.typeText("gr");
    await settle();
    expect(h.input()?.value).toBe("gr");
    expect(h.log).toEqual([]);
    await press("\\", { ctrl: true });
    expect(h.log).toEqual(["detach"]);
  });

  test("an escape sequence is never dispatched by the engine: its letters stay movement", async () => {
    const { h, press } = await setup();
    await press("k");
    await press("j");
    expect(h.log).toEqual(["up", "down"]);
  });

  test("help sees sequences as spelled, an escape sequence among them", async () => {
    const { h } = await setup();
    const reachable = reachableBindings(h.keymap, h.list());
    const by = (cmd: string) => reachable.find((b) => b.cmd === cmd);
    expect(by("goto.rail")?.keys).toBe("gr");
    expect(by("goto.rail")?.strokes).toEqual(["g", "r"]);
    expect(by("filter.started")?.keys).toBe("F");
    expect(by("escape.rail")?.escape).toBe(true);
    expect(by("escape.rail")?.keys).toBe("kj");
  });

  test("the which-key popup lists the next keys once the sequence has waited", async () => {
    const { t, press, settle } = await setup();
    await press("g");
    expect(t.captureCharFrame()).not.toContain("the inbox");
    await settle(60);
    const frame = t.captureCharFrame();
    expect(frame).toContain("r  go to the rail");
    expect(frame).toContain("i  go to the inbox");
    await press("ESCAPE");
    await settle(60);
    expect(t.captureCharFrame()).not.toContain("the inbox");
  });
});
