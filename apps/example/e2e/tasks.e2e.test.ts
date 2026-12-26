// The example app driven in a real terminal: keys in, screens asserted.

import { expect } from "bun:test";
import { defineTui, opentuiApp } from "@andycmaj/tui-test";

const { test } = defineTui({
  app: opentuiApp({ cwd: `${import.meta.dir}/..` }),
  size: { cols: 100, rows: 30 },
});

test("first screen", async ({ term }) => {
  await expect(term.getByText("Tasks")).toBeVisible();
  await expect(term.row(-1)).toContainText("? help");
  await expect(term).toMatchScreenSnapshot();
});

test("j moves the cursor and the detail pane follows", async ({ term }) => {
  await expect(term.getByText("▸ ✓ Wire up the keymap")).toBeVisible();

  await term.press("j");
  await expect(term.getByText("▸ ◐ Adopt the theme system")).toBeVisible();
  // The detail pane sits right of the list and titles the selected task.
  await expect(term.region({ left: 44, height: 3 })).toContainText(
    "Adopt the theme system",
  );

  await term.press("k");
  await expect(term.getByText("▸ ✓ Wire up the keymap")).toBeVisible();
});

test("the selection is a highlight, not just the ▸ marker", async ({
  term,
}) => {
  // The default theme's accent; the focused list paints the selected row in it.
  const selected = term.getByStyle({ bg: "#fab283" });
  await expect(selected).toContainText("Wire up the keymap");

  await term.press("j");
  await expect(selected).toContainText("Adopt the theme system");
  await expect(selected).not.toContainText("Wire up the keymap");
  await expect(term.getByText("▸ ◐ Adopt the theme system")).toHaveStyle({
    bg: "#fab283",
  });
});

test("the palette input takes the cursor", async ({ term }) => {
  await expect(term).toContainText("Tasks");
  await term.press(":");
  await expect(term).toHaveCursorAt({ row: 6, col: 5, visible: true });
  await term.type("cyc");
  await expect(term).toHaveCursorAt({ row: 6, col: 8 });
});

test("? opens keyboard help and Escape closes it", async ({ term }) => {
  await expect(term).toContainText("Tasks");
  await term.press("?");
  await expect(term.getByText("Keyboard Shortcuts")).toBeVisible();
  await expect(term).toContainText(/q\/\^c\s+quit/);

  await term.press("Escape");
  await expect(term.getByText("Keyboard Shortcuts")).not.toBeVisible();
});

test("the palette filters commands and runs one", async ({ term }) => {
  await expect(term).toContainText("Tasks");
  await term.press(":");
  // The palette opens on the focused pane's commands; Tab shows all of them.
  await expect(term.getByText("Open: Wire up the keymap")).toBeVisible();
  await term.press("Tab");
  await expect(term.getByText("Cycle theme (current: default)")).toBeVisible();

  await expect(term.getByText("Open: ").first()).toBeVisible();
  await term.type("cycle");
  await expect(term.getByText("Open: ")).toHaveCount(0);
  await term.press("Enter");
  await expect(term.getByText("Commands")).not.toBeVisible();

  // THEME_NAMES order: default -> terminal -> mono -> tokyo-night.
  // It reopens in the mode it was left in.
  await term.press(":");
  await expect(term.getByText("Cycle theme (current: terminal)")).toBeVisible();
});

test("a narrow terminal keeps the footer", async ({ term }) => {
  await expect(term).toContainText("Tasks");
  await term.resize({ cols: 60, rows: 20 });
  await expect(term.row(-1)).toContainText("? help");
  await expect(term.getByText("Wire up the keymap").first()).toBeVisible();
});

test("q quits cleanly", async ({ term }) => {
  await expect(term).toContainText("Tasks");
  await term.press("q");
  expect(await term.exited()).toEqual({ exitCode: 0, signalCode: null });
});
