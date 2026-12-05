// The site's scripts run under plain `bun run`, with no Solid preload, so
// nothing they load may be JSX: a .tsx module reached through a value import
// fails to load ("jsxDEV is not a function") on some bun versions and not
// others, so loading them here would prove nothing. This walks the import
// graph statically instead. A type-only import is erased and may name a .tsx.

import { expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";

const SCRIPTS = import.meta.dir;
const MONOREPO = resolve(SCRIPTS, "../../..");
const transpiler = new Bun.Transpiler({ loader: "ts" });

// Each module reached from `from`, with the chain that reached it.
function reach(from: string): Map<string, string[]> {
  const seen = new Map<string, string[]>([[from, [from]]]);
  const queue = [from];
  for (let file = queue.shift(); file; file = queue.shift()) {
    if (/\.[jt]sx$/.test(file)) continue;
    const chain = seen.get(file) ?? [file];
    for (const { path } of transpiler.scan(readFileSync(file, "utf8"))
      .imports) {
      if (!path.startsWith(".")) continue;
      const next = Bun.resolveSync(path, dirname(file));
      if (seen.has(next)) continue;
      seen.set(next, [...chain, next]);
      queue.push(next);
    }
  }
  return seen;
}

const scripts = readdirSync(SCRIPTS)
  .filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"))
  .map((f) => join(SCRIPTS, f));

test.each(scripts.map((s) => [relative(MONOREPO, s)]))(
  "%s loads nothing that needs the Solid preload",
  (script) => {
    const jsx = [...reach(resolve(MONOREPO, script)).entries()]
      .filter(([file]) => /\.[jt]sx$/.test(file))
      .map(([, chain]) => chain.map((f) => relative(MONOREPO, f)).join(" -> "));
    expect(jsx).toEqual([]);
  },
);
