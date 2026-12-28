// Run by terminal.e2e.test.ts in a child `bun test`: assertions that must
// fail, which bun cannot check in-process (a caught failing matcher still
// fails the test). Not a test of its own.

import { expect } from "bun:test";
import { commandApp, defineTui } from "../../src";

const { test } = defineTui({
  app: commandApp([
    "sh",
    "-c",
    String.raw`printf '\033[1mbold\033[0m\n'; sleep 0.5; echo late; exec sleep 30`,
  ]),
  size: { cols: 30, rows: 4 },
  within: 300,
  outputDir: process.env.TUITEST_FIXTURE_OUT ?? "test-results",
});

test("toHaveStyle on a blank row", async ({ term }) => {
  await expect(term).toContainText("bold");
  await expect(term.row(2)).toHaveStyle({ bold: true });
});

test("not.toHaveStyle before the text exists", async ({ term }) => {
  await expect(term.getByText("never drawn")).not.toHaveStyle({ bold: true });
});

test("a Screen does not wait", async ({ term }) => {
  await expect(term).toContainText("bold");
  await expect(await term.screen()).toContainText("late");
});
