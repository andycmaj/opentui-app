// A user's key overrides laid over an app's table: command id to key, one key
// per command, replacing its default everywhere the command is bound; null
// unbinds it. `relevant` and descriptions stay the app's. An override that
// cannot apply is refused with its reason, and the command keeps its default.

import type { BindingSpec, KeymapTable } from "./keymap";
import { escapeLetters, keyProblem } from "./key-spelling";

export type KeyOverrides = Record<string, string | null>;

export interface RefusedOverride {
  cmd: string;
  key: string | null;
  why: string;
}

export interface AppliedOverrides<Ctx> {
  table: KeymapTable<Ctx>;
  refused: RefusedOverride[];
}

function lay<Ctx>(
  table: KeymapTable<Ctx>,
  overrides: Map<string, string | null>,
): KeymapTable<Ctx> {
  return Object.fromEntries(
    Object.entries(table).map(([scope, specs]) => {
      const done = new Set<string>();
      const out: BindingSpec<Ctx>[] = [];
      for (const spec of specs) {
        if (!overrides.has(spec.cmd)) {
          out.push(spec);
          continue;
        }
        const key = overrides.get(spec.cmd);
        // One key per command: its other bindings in the scope go.
        if (key === null || key === undefined || done.has(spec.cmd)) continue;
        done.add(spec.cmd);
        out.push({ ...spec, key });
      }
      return [scope, out];
    }),
  );
}

// Commands an override put on a key another command holds in the same scope.
function clashes<Ctx>(
  table: KeymapTable<Ctx>,
  overridden: Set<string>,
): Map<string, string> {
  const out = new Map<string, string>();
  for (const [scope, specs] of Object.entries(table)) {
    const byKey = new Map<string, string[]>();
    for (const spec of specs) {
      const cmds = byKey.get(spec.key) ?? [];
      if (!cmds.includes(spec.cmd)) cmds.push(spec.cmd);
      byKey.set(spec.key, cmds);
    }
    for (const [key, cmds] of byKey) {
      if (cmds.length < 2) continue;
      for (const cmd of cmds) {
        if (!overridden.has(cmd)) continue;
        const others = cmds.filter((c) => c !== cmd).join(", ");
        out.set(cmd, `${key} is ${others} in ${scope}`);
      }
    }
  }
  return out;
}

export function applyKeyOverrides<Ctx>(
  table: KeymapTable<Ctx>,
  overrides: KeyOverrides,
): AppliedOverrides<Ctx> {
  const specsOf = new Map<string, BindingSpec<Ctx>>();
  for (const specs of Object.values(table)) {
    for (const spec of specs) {
      if (!specsOf.has(spec.cmd)) specsOf.set(spec.cmd, spec);
    }
  }
  const refused: RefusedOverride[] = [];
  const valid = new Map<string, string | null>();
  for (const [cmd, key] of Object.entries(overrides)) {
    const spec = specsOf.get(cmd);
    if (!spec) {
      refused.push({ cmd, key, why: "no such command" });
      continue;
    }
    if (key !== null) {
      const problem = keyProblem(key);
      if (problem) {
        refused.push({ cmd, key, why: problem });
        continue;
      }
      if (spec.escape && !escapeLetters(key)) {
        refused.push({
          cmd,
          key,
          why: "an escape sequence is two plain letters (k,j)",
        });
        continue;
      }
    }
    valid.set(cmd, key);
  }
  // Refusing one override can free a key another clashed on, so settle.
  for (;;) {
    const laid = lay(table, valid);
    const clash = clashes(laid, new Set(valid.keys()));
    if (clash.size === 0) return { table: laid, refused };
    for (const [cmd, why] of clash) {
      refused.push({ cmd, key: valid.get(cmd) ?? null, why });
      valid.delete(cmd);
    }
  }
}
