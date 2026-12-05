import { afterEach, describe, expect, test } from "bun:test";
import { createSignal, type JSX } from "solid-js";
import { testRender } from "@opentui/solid";
import type { Renderable } from "@opentui/core";
import { ThemeProvider } from "../theme";
import { FocusProvider, useFocus } from "../context/focus";
import { Pane } from "../components/pane";
import { BaseCommands } from "./commands";
import { KeymapProvider } from "./keymap-context";
import { baseAppBindings, navBindings, type KeymapTable } from "./keymap";
import { useScope } from "./use-scope";
import { useKeyPassthrough } from "./use-key-passthrough";

const table: KeymapTable = {
  app: baseAppBindings,
  tree: navBindings(),
  term: [
    { key: "ctrl+]", cmd: "term.detach", desc: "detach", help: "detach" },
    { key: "k,j", cmd: "term.detach", desc: "detach", escape: true },
  ],
};

const [enabled, setEnabled] = createSignal(true);
const [escapes, setEscapes] = createSignal(true);

function Shell(props: { log: string[] }) {
  const focus = useFocus();
  let layout: Renderable | undefined;
  let tree: Renderable | undefined;
  let term: Renderable | undefined;

  useScope(
    "app",
    {
      [BaseCommands.APP_QUIT]: () => props.log.push("quit"),
      [BaseCommands.FOCUS_NEXT]: () => focus.cyclePane(),
      [BaseCommands.PALETTE_OPEN]: () => props.log.push("palette"),
    },
    { target: () => layout },
  );
  useScope(
    "tree",
    { [BaseCommands.NAV_DOWN]: () => props.log.push("tree:down") },
    { target: () => tree },
  );
  useScope(
    "term",
    {
      "term.detach": () => {
        props.log.push("detach");
        focus.setActivePane("tree");
      },
    },
    { target: () => term },
  );
  useKeyPassthrough("term", (e) => props.log.push(`pty:${e.name}`), {
    target: () => term,
    enabled,
    escapes,
  });

  return (
    <box ref={(r: Renderable) => (layout = r)} flexDirection="row">
      <Pane name="tree" variant="sidebar" ref={(r) => (tree = r)}>
        <text>tree</text>
      </Pane>
      <Pane name="term" variant="content" ref={(r) => (term = r)}>
        <text>term</text>
      </Pane>
    </box>
  );
}

let destroy: (() => void) | undefined;
afterEach(() => {
  destroy?.();
  setEnabled(true);
  setEscapes(true);
});

async function setup() {
  const log: string[] = [];
  const Root = (): JSX.Element => (
    <ThemeProvider>
      <FocusProvider panes={["tree", "term"]}>
        <KeymapProvider keymap={table}>
          <Shell log={log} />
        </KeymapProvider>
      </FocusProvider>
    </ThemeProvider>
  );
  const t = await testRender(Root, { width: 80, height: 20 });
  destroy = () => t.renderer.destroy();
  const settle = async () => {
    await new Promise((r) => setTimeout(r, 20));
    await t.renderOnce();
  };
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const press = async (
    key: string,
    mods?: { shift?: boolean; ctrl?: boolean },
  ) => {
    t.mockInput.pressKey(key, mods);
    await settle();
  };
  await settle();
  return { log, press, t, wait };
}

describe("useKeyPassthrough", () => {
  test("while focused, app and pane keys go to the handler instead", async () => {
    const { log, press } = await setup();
    await press("TAB");
    await press("q");
    await press(":");
    await press("TAB");
    await press("c", { ctrl: true });
    expect(log).toEqual(["pty:q", "pty::", "pty:tab", "pty:c"]);
  });

  test("the scope's own bindings still dispatch", async () => {
    const { log, press } = await setup();
    await press("TAB");
    await press("]", { ctrl: true });
    await press("j");
    expect(log).toEqual(["detach", "tree:down"]);
  });

  test("outside the target, keys dispatch normally", async () => {
    const { log, press } = await setup();
    await press("j");
    await press("q");
    expect(log).toEqual(["tree:down", "quit"]);
  });

  test("disabled passthrough leaves keys to the keymap", async () => {
    const { log, press } = await setup();
    await press("TAB");
    setEnabled(false);
    await press("q");
    expect(log).toEqual(["quit"]);
  });

  test("an escape sequence detaches, and its first letter never reaches the handler", async () => {
    const { log, t, wait } = await setup();
    t.mockInput.pressKey("TAB");
    await wait(20);
    t.mockInput.pressKey("k");
    t.mockInput.pressKey("j");
    await wait(20);
    expect(log).toEqual(["detach"]);
  });

  test("a held letter goes on after the window, or ahead of the next key", async () => {
    const { log, press, t, wait } = await setup();
    await press("TAB");
    t.mockInput.pressKey("k");
    expect(log).toEqual([]);
    await wait(250);
    expect(log).toEqual(["pty:k"]);
    t.mockInput.pressKey("k");
    t.mockInput.pressKey("x");
    await wait(20);
    expect(log).toEqual(["pty:k", "pty:k", "pty:x"]);
  });

  test("escapes off: every letter goes straight through", async () => {
    const { log, press } = await setup();
    await press("TAB");
    setEscapes(false);
    await press("k");
    await press("j");
    expect(log).toEqual(["pty:k", "pty:j"]);
  });
});
