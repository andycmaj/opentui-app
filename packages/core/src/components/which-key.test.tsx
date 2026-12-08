// Where the which-key popup lands: two columns in from the right by default,
// at a `left` column when asked, and pulled back left on a terminal too
// narrow to hold it at that column.

import { afterEach, describe, expect, test } from "bun:test";
import type { JSX } from "solid-js";
import { testRender } from "@opentui/solid";
import { ThemeProvider } from "../theme";
import { FocusProvider } from "../context/focus";
import { KeymapProvider } from "../keyboard/keymap-context";
import type { KeymapTable } from "../keyboard/keymap";
import { useScope } from "../keyboard/use-scope";
import { whichKeyLeft, whichKeyWidth } from "../keyboard/which-key";
import { WhichKey, type WhichKeyProps } from "./which-key";

const table: KeymapTable = {
  app: [
    { key: "g,r", cmd: "goto.rail", desc: "go to the rail" },
    { key: "g,i", cmd: "goto.inbox", desc: "go to the inbox" },
    { key: "g,t,a", cmd: "goto.tab", desc: "tab a" },
  ],
};

// The popup for "g": keys r, i and the group t ("+tabs").
const POPUP_WIDTH = whichKeyWidth([
  { key: "r", desc: "go to the rail", group: false },
  { key: "i", desc: "go to the inbox", group: false },
  { key: "t", desc: "tabs", group: true },
]);

function Shell(props: { place: WhichKeyProps<unknown> }) {
  const noop = () => {};
  useScope("app", { "goto.rail": noop, "goto.inbox": noop, "goto.tab": noop });
  return (
    <box width="100%" height="100%">
      <WhichKey bottom={0} {...props.place} />
    </box>
  );
}

let destroy: (() => void) | undefined;
afterEach(() => destroy?.());

// The popup's frame as drawn: its top border carries the pending key, " g ".
async function popupFor(
  place: WhichKeyProps<unknown>,
  width: number,
): Promise<{ left: number; right: number }> {
  const Root = (): JSX.Element => (
    <ThemeProvider>
      <FocusProvider panes={[]}>
        <KeymapProvider
          keymap={table}
          groups={{ "g,t": "tabs" }}
          timing={{ sequenceMs: 500, whichKeyMs: 20 }}
        >
          <Shell place={place} />
        </KeymapProvider>
      </FocusProvider>
    </ThemeProvider>
  );
  const t = await testRender(Root, { width, height: 12 });
  destroy = () => t.renderer.destroy();
  const settle = async (ms = 20) => {
    await new Promise((r) => setTimeout(r, ms));
    await t.renderOnce();
  };
  await settle();
  t.mockInput.pressKey("g");
  await settle(80);
  const frame = t.captureCharFrame();
  const line = frame.split("\n").find((l) => l.includes("─ g ─"));
  if (!line) throw new Error(`no which-key popup in:\n${frame}`);
  const left = line.lastIndexOf("┌", line.indexOf("─ g ─"));
  const right = line.indexOf("┐", left);
  return { left, right };
}

describe("WhichKey placement", () => {
  test("defaults to two columns in from the right", async () => {
    const { left, right } = await popupFor({}, 80);
    expect(right).toBe(80 - 1 - 2);
    expect(right - left + 1).toBe(POPUP_WIDTH);
  });

  test("right sets the inset from the right edge", async () => {
    const { right } = await popupFor({ right: 5 }, 80);
    expect(right).toBe(80 - 1 - 5);
  });

  test("left puts the popup's left edge at that column", async () => {
    const { left, right } = await popupFor({ left: 10 }, 80);
    expect(left).toBe(10);
    expect(right - left + 1).toBe(POPUP_WIDTH);
  });

  test("left wins over right", async () => {
    const { left } = await popupFor({ left: 4, right: 5 }, 80);
    expect(left).toBe(4);
  });

  test("a narrow terminal pulls a left popup back so it fits", async () => {
    const width = POPUP_WIDTH + 6;
    const { left, right } = await popupFor({ left: 20 }, width);
    expect(left).toBe(width - POPUP_WIDTH);
    expect(right).toBe(width - 1);
  });
});

describe("whichKeyWidth", () => {
  test("is the longest key, the longest words and the frame", () => {
    // key 3 + words "+tabs" 5 + border, padding and gap 6.
    expect(
      whichKeyWidth([
        { key: "ctl", desc: "x", group: false },
        { key: "t", desc: "tabs", group: true },
      ]),
    ).toBe(14);
  });
});

describe("whichKeyLeft", () => {
  test("keeps the wanted column when the popup fits", () => {
    expect(whichKeyLeft(50, 40, 160)).toBe(50);
  });

  test("pulls back left on a narrow terminal", () => {
    expect(whichKeyLeft(50, 40, 70)).toBe(30);
  });

  test("never goes past column 0 when the popup is wider than the screen", () => {
    expect(whichKeyLeft(50, 90, 70)).toBe(0);
  });
});
