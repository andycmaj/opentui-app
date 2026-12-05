import { describe, expect, test } from "bun:test";
import { getHelpItems, type HelpBinding } from "./keymap-utils";
import { whichKeyEntries } from "./which-key";

interface Ctx {
  project: boolean;
}

const b = (
  key: string,
  cmd: string,
  desc: string,
  extra: Partial<HelpBinding<Ctx>> = {},
): HelpBinding<Ctx> => ({
  cmd,
  keys: key.replaceAll(",", ""),
  strokes: key.split(","),
  desc,
  ...extra,
});

const bindings: HelpBinding<Ctx>[] = [
  b("j", "nav.down", "down"),
  b("g,r", "goto.rail", "the rail"),
  b("g,i", "goto.inbox", "the inbox"),
  b("g,t,a", "goto.tab.a", "tab a"),
  b("x,i", "task.ignore", "ignore", { relevant: (c) => !c.project }),
  b("x,a", "project.archive", "archive", {
    help: "archive",
    relevant: (c) => c.project,
  }),
  b("k,j", "escape.rail", "leave", { escape: true, help: "rail" }),
  b("?", "help", "help", { help: "help" }),
];
const groups = { g: "go to", x: "clear", "g,t": "tabs" };

describe("which-key entries", () => {
  test("lists the keys after the pending ones, groups marked", () => {
    expect(whichKeyEntries(bindings, "g", groups)).toEqual([
      { key: "r", desc: "the rail", group: false },
      { key: "i", desc: "the inbox", group: false },
      { key: "t", desc: "tabs", group: true },
    ]);
    expect(whichKeyEntries(bindings, "g,t", groups)).toEqual([
      { key: "a", desc: "tab a", group: false },
    ]);
  });

  test("only what is relevant to the row", () => {
    expect(whichKeyEntries(bindings, "x", groups, { project: true })).toEqual([
      { key: "a", desc: "archive", group: false },
    ]);
  });

  test("nothing pending, nothing listed; an escape sequence never", () => {
    expect(whichKeyEntries(bindings, "", groups)).toEqual([]);
    expect(whichKeyEntries(bindings, "k", groups)).toEqual([]);
  });
});

describe("footer items with groups", () => {
  test("a labeled prefix stands for its sequences; one that applies alone shows itself", () => {
    const project = bindings.filter(
      (x) => x.relevant?.({ project: true }) ?? true,
    );
    expect(getHelpItems(project, { groups })).toEqual([
      { keys: "g", text: "go to" },
      { keys: "xa", text: "archive" },
      { keys: "kj", text: "rail" },
      { keys: "?", text: "help" },
    ]);
  });
});
