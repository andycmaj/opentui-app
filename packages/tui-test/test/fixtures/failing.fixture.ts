// Run by terminal.e2e.test.ts in a child `bun test`, which checks what a
// failing test leaves behind. Not a test of its own.

import { expect } from "bun:test";
import { commandApp, defineTui } from "../../src";

const { test } = defineTui({
  app: commandApp([
    "sh",
    "-c",
    "echo 'hello from the app'; echo 'to stderr' >&2; exec sleep 30",
  ]),
  size: { cols: 40, rows: 6 },
  outputDir: process.env.TUITEST_FIXTURE_OUT ?? "test-results",
});

test("fails waiting for text that never comes", async ({ term }) => {
  await expect(term).toContainText("hello");
  await term.press("x");
  await expect(term).toContainText("goodbye", { timeout: 300 });
});
