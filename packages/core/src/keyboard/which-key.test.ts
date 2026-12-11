import { describe, expect, test } from "bun:test";
import { getHelpItems, inContext, type HelpBinding } from "./keymap-utils";
import { whichKeyEntries } from "./which-key";

interface Ctx {
  project: boolean;
}

const b = <C = Ctx>(
  key: string,
  cmd: string,
  desc: string,
  extra: Partial<HelpBinding<C>> = {},
): HelpBinding<C> => ({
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

interface LinkCtx {
  titles: string[];
}

// l then a digit opens a link, each digit named by its link's title; l,m
// says how many more there are, only when there are.
const links: HelpBinding<LinkCtx>[] = [
  ...[0, 1, 2].map((i) =>
    b<LinkCtx>(`l,${i + 1}`, `link.${i + 1}`, `link ${i + 1}`, {
      label: (c: LinkCtx) => c.titles[i] ?? null,
    }),
  ),
  b<LinkCtx>("l,m", "link.more", "more links", {
    label: (c) => (c.titles.length > 3 ? `+${c.titles.length - 3} more` : null),
  }),
  b<LinkCtx>("l,o", "link.open", "open links", { label: () => undefined }),
];

describe("which-key labels from the context", () => {
  test("a label replaces desc; null hides the key; undefined keeps desc", () => {
    expect(
      whichKeyEntries(links, "l", {}, { titles: ["Design doc", "The PR"] }),
    ).toEqual([
      { key: "1", desc: "Design doc", group: false },
      { key: "2", desc: "The PR", group: false },
      { key: "o", desc: "open links", group: false },
    ]);
    expect(
      whichKeyEntries(
        links,
        "l",
        {},
        { titles: ["a", "b", "c", "d", "e"] },
      ).map((e) => e.desc),
    ).toEqual(["a", "b", "c", "+2 more", "open links"]);
  });

  test("without a context, labels are not read and desc shows", () => {
    expect(whichKeyEntries(links, "l", {}).map((e) => e.desc)).toEqual([
      "link 1",
      "link 2",
      "link 3",
      "more links",
      "open links",
    ]);
  });

  test("a hidden key does not shadow the same key in an outer layer", () => {
    const outer = b<LinkCtx>("l,1", "outer.one", "outer one");
    expect(whichKeyEntries([...links, outer], "l", {}, { titles: [] })).toEqual(
      [
        { key: "o", desc: "open links", group: false },
        { key: "1", desc: "outer one", group: false },
      ],
    );
  });

  test("the footer's lone sequence under a prefix shows its label", () => {
    const shown = inContext(links, { titles: ["Design doc"] });
    expect(getHelpItems(shown, { groups: { l: "links" } })).toEqual([
      { keys: "l", text: "links" },
    ]);
    const lone = inContext(links.slice(0, 3), { titles: ["Design doc"] });
    expect(getHelpItems(lone, { groups: { l: "links" } })).toEqual([
      { keys: "l1", text: "Design doc" },
    ]);
  });
});

describe("which-key empty hint", () => {
  const empty = { l: "no links" };
  const onlyDigits = links.slice(0, 4);

  test("a prefix whose keys are all hidden here shows its hint", () => {
    expect(
      whichKeyEntries(onlyDigits, "l", {}, { titles: [] }, { empty }),
    ).toEqual([{ key: "", desc: "no links", group: false, hint: true }]);
  });

  test("no hint while any key under the prefix shows", () => {
    expect(
      whichKeyEntries(onlyDigits, "l", {}, { titles: ["x"] }, { empty }),
    ).toEqual([{ key: "1", desc: "x", group: false }]);
  });

  test("no hint for a prefix nothing here binds, or one without a hint", () => {
    expect(
      whichKeyEntries(bindings, "l", groups, { project: true }, { empty }),
    ).toEqual([]);
    expect(
      whichKeyEntries(onlyDigits, "l", {}, { titles: [] }, { empty: {} }),
    ).toEqual([]);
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
