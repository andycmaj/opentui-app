// Esc on an error toast dismisses it and does nothing else: not the focused
// pane's Esc, not an open modal's. A key passthrough still gets Esc, since it
// runs ahead of every layer.

import { afterEach, describe, expect, test } from "bun:test";
import { createSignal, Show, type JSX } from "solid-js";
import { testRender } from "@opentui/solid";
import type { Renderable } from "@opentui/core";
import { ThemeProvider } from "../theme";
import { FocusProvider, useFocus } from "../context/focus";
import { ToastProvider, useToast, type Toasts } from "../context/toast";
import { BaseCommands } from "../keyboard/commands";
import { KeymapProvider } from "../keyboard/keymap-context";
import { baseAppBindings, type KeymapTable } from "../keyboard/keymap";
import { useScope } from "../keyboard/use-scope";
import { useKeyPassthrough } from "../keyboard/use-key-passthrough";
import { Modal } from "./modal";
import { Pane } from "./pane";
import { errorHint, Toast } from "./toast";

const BACK = "tree.back";
const OPEN = "app.open";

const baseTable: KeymapTable = {
  app: [...baseAppBindings, { key: "o", cmd: OPEN, desc: "open modal" }],
  tree: [{ key: "escape", cmd: BACK, desc: "back" }],
  term: [{ key: "ctrl+]", cmd: "term.detach", desc: "detach" }],
};

let destroy: (() => void) | undefined;
afterEach(() => {
  destroy?.();
  destroy = undefined;
});

interface Setup {
  log: string[];
  toasts: Toasts;
  press: (key: string, mods?: { ctrl?: boolean }) => Promise<void>;
  frame: () => string;
}

async function setup(
  opts: { table?: KeymapTable; dismissHint?: () => string | undefined } = {},
): Promise<Setup> {
  const log: string[] = [];
  let toasts: Toasts | undefined;

  function Shell(): JSX.Element {
    const focus = useFocus();
    toasts = useToast();
    const [open, setOpen] = createSignal(false);
    let layout: Renderable | undefined;
    let tree: Renderable | undefined;
    let term: Renderable | undefined;
    useScope(
      "app",
      {
        [BaseCommands.FOCUS_NEXT]: () => focus.cyclePane(),
        [OPEN]: () => setOpen(true),
      },
      { target: () => layout },
    );
    useScope(
      "tree",
      { [BACK]: () => log.push("tree:back") },
      {
        target: () => tree,
      },
    );
    useScope(
      "term",
      { "term.detach": () => focus.setActivePane("tree") },
      { target: () => term },
    );
    useKeyPassthrough("term", (e) => log.push(`pty:${e.name}`), {
      target: () => term,
    });
    return (
      <box ref={(r: Renderable) => (layout = r)} flexDirection="row">
        <Pane name="tree" variant="sidebar" ref={(r) => (tree = r)}>
          <text>tree</text>
        </Pane>
        <Pane name="term" variant="content" ref={(r) => (term = r)}>
          <text>term</text>
        </Pane>
        <Show when={open()}>
          <Modal
            onClose={() => {
              log.push("modal:close");
              setOpen(false);
            }}
          >
            <text>Dialog body</text>
          </Modal>
        </Show>
      </box>
    );
  }

  const Root = (): JSX.Element => (
    <ThemeProvider>
      <FocusProvider panes={["tree", "term"]}>
        <ToastProvider>
          <KeymapProvider keymap={opts.table ?? baseTable}>
            <Shell />
            <Toast dismissHint={opts.dismissHint?.()} />
          </KeymapProvider>
        </ToastProvider>
      </FocusProvider>
    </ThemeProvider>
  );
  const t = await testRender(Root, { width: 100, height: 30 });
  destroy = () => t.renderer.destroy();
  const settle = async (): Promise<void> => {
    await new Promise((r) => setTimeout(r, 20));
    await t.renderOnce();
  };
  await settle();
  if (!toasts) throw new Error("no toasts");
  const live = toasts;
  return {
    log,
    toasts: live,
    frame: () => t.captureCharFrame(),
    press: async (key, mods) => {
      t.mockInput.pressKey(key, mods);
      await settle();
    },
  };
}

// showToast outside a key handler: give the renderer a frame to catch up.
async function raise(s: Setup, message: string): Promise<void> {
  s.toasts.showToast(message, 2000, "error");
  await s.press("F24");
}

describe("errorHint", () => {
  test("names the key, the repeats and what waits under it", () => {
    const e = { id: 1, message: "x", times: 1 };
    expect(errorHint(e, 0)).toBe("esc dismiss");
    expect(errorHint({ ...e, times: 3 }, 2)).toBe("×3 · esc dismiss · 2 more");
    expect(errorHint(e, 0, "ctrl+] then esc dismiss")).toBe(
      "ctrl+] then esc dismiss",
    );
  });
});

describe("Toast", () => {
  test("Esc dismisses the error, not the focused pane's Esc", async () => {
    const s = await setup();
    await raise(s, "it broke");
    expect(s.frame()).toContain("it broke");
    expect(s.frame()).toContain("esc dismiss");
    await s.press("ESCAPE");
    expect(s.frame()).not.toContain("it broke");
    expect(s.log).toEqual([]);
    await s.press("ESCAPE");
    expect(s.log).toEqual(["tree:back"]);
  });

  test("errors stack: the newest shows with the count, Esc takes one", async () => {
    const s = await setup();
    await raise(s, "first error");
    await raise(s, "second error");
    await raise(s, "second error");
    expect(s.frame()).toContain("second error");
    expect(s.frame()).toContain("×2 · esc dismiss · 1 more");
    expect(s.frame()).not.toContain("first error");
    await s.press("ESCAPE");
    expect(s.frame()).toContain("first error");
    expect(s.frame()).not.toContain("second error");
    await s.press("ESCAPE");
    expect(s.frame()).not.toContain("first error");
    expect(s.log).toEqual([]);
  });

  test("over a modal, Esc dismisses the error first, then closes the modal", async () => {
    const s = await setup();
    await s.press("o");
    expect(s.frame()).toContain("Dialog body");
    await raise(s, "it broke");
    await s.press("ESCAPE");
    expect(s.frame()).not.toContain("it broke");
    expect(s.frame()).toContain("Dialog body");
    expect(s.log).toEqual([]);
    await s.press("ESCAPE");
    expect(s.log).toEqual(["modal:close"]);
    expect(s.frame()).not.toContain("Dialog body");
  });

  test("a key passthrough still gets Esc; the hint says what to do", async () => {
    const [attached, setAttached] = createSignal(false);
    const s = await setup({
      dismissHint: () => (attached() ? "ctrl+] then esc dismiss" : undefined),
    });
    await raise(s, "it broke");
    await s.press("TAB");
    setAttached(true);
    await s.press("F24");
    s.log.length = 0;
    expect(s.frame()).toContain("ctrl+] then esc dismiss");
    await s.press("ESCAPE");
    expect(s.log).toEqual(["pty:escape"]);
    expect(s.frame()).toContain("it broke");
    await s.press("]", { ctrl: true });
    setAttached(false);
    await s.press("F24");
    s.log.length = 0;
    expect(s.frame()).toContain("esc dismiss");
    expect(s.frame()).not.toContain("ctrl+] then");
    await s.press("ESCAPE");
    expect(s.frame()).not.toContain("it broke");
    expect(s.log).toEqual([]);
  });

  test("with no error up, Esc reaches the pane", async () => {
    const s = await setup();
    s.toasts.showToast("saved", 2000);
    await s.press("ESCAPE");
    expect(s.frame()).toContain("saved");
    expect(s.log).toEqual(["tree:back"]);
  });

  test("the app's table can rebind the dismiss key", async () => {
    const s = await setup({
      table: {
        ...baseTable,
        toast: [{ key: "x", cmd: BaseCommands.TOAST_DISMISS, desc: "dismiss" }],
      },
    });
    await raise(s, "it broke");
    await s.press("ESCAPE");
    expect(s.frame()).toContain("it broke");
    expect(s.log).toEqual(["tree:back"]);
    await s.press("x");
    expect(s.frame()).not.toContain("it broke");
  });

  test("a long error wraps onto more lines rather than being cut", async () => {
    const s = await setup();
    const words = "the store refused the write because the disk is full ";
    await raise(s, `${words.repeat(5)}END`);
    const lines = s.frame().split("\n");
    const first = lines.findIndex((l) => l.includes("the store refused"));
    const last = lines.findIndex((l) => l.includes("END"));
    expect(first).toBeGreaterThan(-1);
    expect(last).toBeGreaterThan(first + 2);
    const shown = lines.slice(first, last + 1).join(" ");
    expect(shown.split("refused").length - 1).toBe(5);
  });
});
