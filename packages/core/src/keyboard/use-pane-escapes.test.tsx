import { afterEach, describe, expect, test } from "bun:test";
import { createSignal, type JSX } from "solid-js";
import { testRender } from "@opentui/solid";
import type { InputRenderable, Renderable } from "@opentui/core";
import { ThemeProvider } from "../theme";
import { FocusProvider, useFocus } from "../context/focus";
import { Pane } from "../components/pane";
import { BaseCommands } from "./commands";
import { KeymapProvider } from "./keymap-context";
import { navBindings, type KeymapTable } from "./keymap";
import { useScope } from "./use-scope";
import { usePaneEscapes } from "./use-pane-escapes";

const table: KeymapTable = {
  side: navBindings(),
  list: [
    ...navBindings(),
    { key: "k,j", cmd: "list.leave", desc: "leave", escape: true },
  ],
};

const [enabled, setEnabled] = createSignal(true);

function Shell(props: { log: string[]; input: (r: InputRenderable) => void }) {
  const focus = useFocus();
  let side: Renderable | undefined;
  let list: Renderable | undefined;
  useScope(
    "side",
    {
      [BaseCommands.NAV_DOWN]: () => props.log.push("side:down"),
      [BaseCommands.NAV_UP]: () => props.log.push("side:up"),
    },
    { target: () => side },
  );
  useScope(
    "list",
    {
      [BaseCommands.NAV_DOWN]: () => props.log.push("down"),
      [BaseCommands.NAV_UP]: () => props.log.push("up"),
      "list.leave": () => {
        props.log.push("leave");
        focus.setActivePane("side");
      },
    },
    { target: () => list },
  );
  usePaneEscapes("list", { target: () => list, enabled });
  return (
    <box flexDirection="row">
      <Pane name="side" variant="sidebar" ref={(r) => (side = r)}>
        <text>side</text>
      </Pane>
      <Pane name="list" variant="content" ref={(r) => (list = r)}>
        <text>list</text>
        <input ref={(r: InputRenderable) => props.input(r)} />
      </Pane>
    </box>
  );
}

let destroy: (() => void) | undefined;
afterEach(() => {
  destroy?.();
  setEnabled(true);
});

async function setup() {
  const log: string[] = [];
  let input: InputRenderable | undefined;
  const Root = (): JSX.Element => (
    <ThemeProvider>
      <FocusProvider panes={["list", "side"]}>
        <KeymapProvider keymap={table}>
          <Shell log={log} input={(r) => (input = r)} />
        </KeymapProvider>
      </FocusProvider>
    </ThemeProvider>
  );
  const t = await testRender(Root, { width: 80, height: 20 });
  destroy = () => t.renderer.destroy();
  const wait = async (ms: number) => {
    await new Promise((r) => setTimeout(r, ms));
    await t.renderOnce();
  };
  await wait(20);
  return { log, t, wait, input: () => input };
}

describe("usePaneEscapes", () => {
  test("a lone first letter moves at once", async () => {
    const { log, t, wait } = await setup();
    t.mockInput.pressKey("k");
    expect(log).toEqual(["up"]);
    await wait(20);
  });

  test("typed fast, the second letter runs the sequence instead of moving", async () => {
    const { log, t, wait } = await setup();
    t.mockInput.pressKey("k");
    t.mockInput.pressKey("j");
    await wait(20);
    expect(log).toEqual(["up", "leave"]);
  });

  test("typed slowly, both letters move", async () => {
    const { log, t, wait } = await setup();
    t.mockInput.pressKey("k");
    await wait(250);
    t.mockInput.pressKey("j");
    await wait(20);
    expect(log).toEqual(["up", "down"]);
  });

  test("outside the pane, the letters keep their own keys", async () => {
    const { log, t, wait } = await setup();
    t.mockInput.pressKey("k");
    t.mockInput.pressKey("j");
    await wait(20);
    t.mockInput.pressKey("k");
    t.mockInput.pressKey("j");
    await wait(20);
    expect(log).toEqual(["up", "leave", "side:up", "side:down"]);
  });

  test("disabled, both letters move", async () => {
    const { log, t, wait } = await setup();
    setEnabled(false);
    t.mockInput.pressKey("k");
    t.mockInput.pressKey("j");
    await wait(20);
    expect(log).toEqual(["up", "down"]);
  });

  test("a text input focused in the pane types both letters", async () => {
    const { log, t, wait, input } = await setup();
    input()?.focus();
    await wait(20);
    t.mockInput.pressKey("k");
    t.mockInput.pressKey("j");
    await wait(20);
    expect(log).toEqual([]);
    expect(input()?.value).toBe("kj");
  });
});
