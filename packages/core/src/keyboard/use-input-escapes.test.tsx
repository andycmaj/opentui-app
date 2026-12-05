import { afterEach, describe, expect, test } from "bun:test";
import type { JSX } from "solid-js";
import { testRender } from "@opentui/solid";
import type { InputRenderable } from "@opentui/core";
import { ThemeProvider } from "../theme";
import { FocusProvider } from "../context/focus";
import { Pane } from "../components/pane";
import { KeymapProvider } from "./keymap-context";
import type { KeymapTable } from "./keymap";
import { useScope } from "./use-scope";
import { useInputEscapes } from "./use-input-escapes";

const table: KeymapTable = {
  input: [{ key: "k,j", cmd: "input.leave", desc: "leave", escape: true }],
};

function Shell(props: { log: string[]; input: (r: InputRenderable) => void }) {
  let field: InputRenderable | undefined;
  useScope(
    "input",
    { "input.leave": () => props.log.push("leave") },
    { target: () => field },
  );
  useInputEscapes("input", () => field);
  return (
    <Pane name="box" variant="content">
      <input
        focused
        ref={(r: InputRenderable) => {
          field = r;
          props.input(r);
        }}
      />
    </Pane>
  );
}

let destroy: (() => void) | undefined;
afterEach(() => destroy?.());

async function setup() {
  const log: string[] = [];
  let input: InputRenderable | undefined;
  const Root = (): JSX.Element => (
    <ThemeProvider>
      <FocusProvider panes={["box"]}>
        <KeymapProvider keymap={table}>
          <Shell log={log} input={(r) => (input = r)} />
        </KeymapProvider>
      </FocusProvider>
    </ThemeProvider>
  );
  const t = await testRender(Root, { width: 60, height: 10 });
  destroy = () => t.renderer.destroy();
  const wait = async (ms: number) => {
    await new Promise((r) => setTimeout(r, ms));
    await t.renderOnce();
  };
  await wait(20);
  input?.focus();
  await wait(20);
  return { log, t, wait, input: () => input };
}

describe("useInputEscapes", () => {
  test("typed fast, the sequence runs and its first letter comes back out", async () => {
    const { log, t, wait, input } = await setup();
    await t.mockInput.typeText("ok");
    t.mockInput.pressKey("j");
    await wait(20);
    expect(log).toEqual(["leave"]);
    expect(input()?.value).toBe("o");
  });

  test("typed slowly, both letters stay text", async () => {
    const { log, t, wait, input } = await setup();
    t.mockInput.pressKey("k");
    await wait(250);
    t.mockInput.pressKey("j");
    await wait(20);
    expect(log).toEqual([]);
    expect(input()?.value).toBe("kj");
  });
});
