import { describe, expect, test } from "bun:test";
import { applyMask } from "./matchers";
import { Locator, type ScreenSource } from "./locator";
import { Screen, sliceColumns } from "./screen";

const screen = new Screen(
  [
    " ┃  Tasks          Detail",
    " ┃  ▸ ✓ Wire it    Wire it",
    " ┃    ◐ Theme 日本",
    "",
    "  ? help   ",
  ],
  30,
  6,
);

describe("Screen", () => {
  test("pads to the pane's rows and trims trailing blanks", () => {
    expect(screen.lines).toHaveLength(6);
    expect(screen.lines[4]).toBe("  ? help");
    expect(screen.lines[5]).toBe("");
  });

  test("columns are cells, not string indexes", () => {
    // 日 and 本 are two cells each.
    expect(sliceColumns("ab日本cd", 2, 6)).toBe("日本");
    expect(sliceColumns("ab日本cd", 3, 7)).toBe("本c"); // 日 straddles col 3, so it is dropped
    const [hit] = screen.findText("Theme 日本");
    expect(hit).toEqual({
      top: 2,
      left: 8,
      width: 10,
      height: 1,
      text: "Theme 日本",
    });
  });

  test("finds every occurrence, by string or regex", () => {
    expect(screen.findText("Wire it").map((m) => m.left)).toEqual([8, 19]);
    expect(screen.findText(/[✓◐]/).map((m) => [m.top, m.text])).toEqual([
      [1, "✓"],
      [2, "◐"],
    ]);
  });

  test("text of a region", () => {
    expect(screen.text({ top: 0, left: 19, width: 11, height: 2 })).toBe(
      "Detail\nWire it",
    );
  });

  test("render frames the screen with rulers", () => {
    const out = new Screen(["hi"], 12, 2).render();
    expect(out).toBe(
      [
        "   0         1 ",
        "   012345678901",
        "  ┌────────────",
        "0 │hi",
        "1 │",
      ].join("\n"),
    );
  });

  test("masks keep the layout", () => {
    expect(applyMask("updated 3m ago | ok", [/\d+m ago/])).toBe(
      "updated ██████ | ok",
    );
  });
});

describe("Locator", () => {
  const source: ScreenSource = { screen: async () => screen };
  const root = Locator.root(source);

  test("getByText, nth, count", async () => {
    expect(await root.getByText("Wire it").count()).toBe(2);
    expect(await root.getByText("Wire it").nth(1).boundingBox()).toEqual({
      top: 1,
      left: 19,
      width: 7,
      height: 1,
    });
    expect(await root.getByText("nope").isVisible()).toBe(false);
  });

  test("row counts from the bottom when negative", async () => {
    expect(await root.row(-2).text()).toBe("  ? help");
    expect(await root.row(0).text()).toBe(" ┃  Tasks          Detail");
  });

  test("a region clamped to nothing is no match", async () => {
    expect(await root.row(99).count()).toBe(0);
    expect(await root.row(99).isVisible()).toBe(false);
    expect(await root.region({ left: 500 }).count()).toBe(0);
  });

  test("queries chain inside a region", async () => {
    const detail = root.region({ left: 19 });
    expect(await detail.getByText("Wire it").count()).toBe(1);
    expect(await detail.getByText("Wire it").boundingBox()).toEqual({
      top: 1,
      left: 19,
      width: 7,
      height: 1,
    });
    expect(detail.getByText("Wire it").description).toBe(
      'region({ left: 19 }) >> getByText("Wire it")',
    );
  });
});
