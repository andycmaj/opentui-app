import { describe, expect, test } from "bun:test";
import type { KeymapTable } from "./keymap";
import { applyKeyOverrides } from "./overrides";

const table: KeymapTable = {
  app: [
    { key: "g,r", cmd: "goto.rail", desc: "rail" },
    { key: "F", cmd: "filter.started", desc: "started" },
    { key: "x,i", cmd: "task.ignore", desc: "ignore" },
  ],
  rail: [
    { key: "j", cmd: "nav.down", desc: "down" },
    { key: "down", cmd: "nav.down", desc: "down" },
    { key: "x,a", cmd: "project.archive", desc: "archive" },
  ],
  terminal: [
    { key: "ctrl+\\", cmd: "terminal.detach", desc: "detach" },
    { key: "k,j", cmd: "escape.rail", desc: "leave", escape: true },
  ],
};

const keyOf = (t: KeymapTable, scope: string, cmd: string) =>
  t[scope]?.filter((s) => s.cmd === cmd).map((s) => s.key);

describe("applyKeyOverrides", () => {
  test("an override replaces the command's key, keeping its description", () => {
    const { table: out, refused } = applyKeyOverrides(table, {
      "goto.rail": "g,g",
      "filter.started": "f,s",
    });
    expect(refused).toEqual([]);
    expect(keyOf(out, "app", "goto.rail")).toEqual(["g,g"]);
    expect(out.app?.find((s) => s.cmd === "filter.started")?.desc).toBe(
      "started",
    );
  });

  test("one key per command: its other bindings in a scope go", () => {
    const { table: out } = applyKeyOverrides(table, { "nav.down": "n" });
    expect(keyOf(out, "rail", "nav.down")).toEqual(["n"]);
  });

  test("null unbinds", () => {
    const { table: out } = applyKeyOverrides(table, { "task.ignore": null });
    expect(keyOf(out, "app", "task.ignore")).toEqual([]);
  });

  test("an unknown command, a bad key or a bad escape is refused", () => {
    const { refused } = applyKeyOverrides(table, {
      "no.such": "z",
      "goto.rail": "cmd+r",
      "escape.rail": "ctrl+j",
    });
    expect(refused.map((r) => [r.cmd, r.why])).toEqual([
      ["no.such", "no such command"],
      ["goto.rail", '"cmd" is not a modifier'],
      ["escape.rail", "an escape sequence is two plain letters (k,j)"],
    ]);
  });

  test("a key another command holds in the scope is refused, and both keep their defaults", () => {
    const { table: out, refused } = applyKeyOverrides(table, {
      "project.archive": "j",
    });
    expect(refused).toEqual([
      { cmd: "project.archive", key: "j", why: "j is nav.down in rail" },
    ]);
    expect(keyOf(out, "rail", "project.archive")).toEqual(["x,a"]);
    expect(keyOf(out, "rail", "nav.down")).toEqual(["j", "down"]);
  });

  test("two overrides onto one key are both refused", () => {
    const { refused } = applyKeyOverrides(table, {
      "goto.rail": "z",
      "filter.started": "z",
    });
    expect(refused.map((r) => r.cmd).sort()).toEqual([
      "filter.started",
      "goto.rail",
    ]);
  });
});
