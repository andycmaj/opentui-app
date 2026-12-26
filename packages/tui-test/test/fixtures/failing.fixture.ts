// Run by terminal.e2e.test.ts in a child `bun test`, which checks what a
// failing test leaves behind. Not a test of its own.

import { describe, expect } from "bun:test";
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
  await expect(term).toContainText("goodbye", { within: 300 });
});

// Same name in two describe blocks: each keeps its own artifacts.
describe("first block", () => {
  test("same name", async ({ term }) => {
    await expect(term).toContainText("first", { within: 100 });
  });
});
describe("second block", () => {
  test("same name", async ({ term }) => {
    await expect(term).toContainText("second", { within: 100 });
  });
});

// A step that never returns: the body's deadline, inside bun's timeout,
// still leaves artifacts. The resize lands in the recording.
test(
  "hangs after a resize",
  async ({ term }) => {
    await expect(term).toContainText("hello");
    await term.resize({ cols: 30, rows: 4 });
    await new Promise(() => {});
  },
  { timeout: 2_000 },
);
