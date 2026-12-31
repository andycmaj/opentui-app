// Help/footer/palette derivations. The footer and palette read the bindings
// reachable from the focused pane off the live keymap; the keyboard-help modal
// reads every scope from the declarative table. Either way a binding is only
// ever described once.

import type { Renderable } from "@opentui/core";
import { BaseCommands, type Command } from "./commands";
import type { BindingSpec, KeyGroups, KeymapTable, Scope } from "./keymap";
import type { AppKeymap } from "./keymap-context";
import { asHelpQuery } from "./help-query";
import { keyStrokes } from "./key-spelling";

export interface KeyStroke {
  name: string;
  ctrl?: boolean;
  shift?: boolean;
  alt?: boolean;
}

const SPECIAL_NAMES: Record<string, string> = {
  return: "Enter",
  tab: "Tab",
};

// ^e for ctrl+e, G for shift+g, M-h for alt+h (as tmux and emacs write it),
// friendly names for special keys.
export function formatStroke(stroke: KeyStroke): string {
  let display = stroke.name;
  if (stroke.ctrl) display = `^${display}`;
  if (stroke.shift) display = display.toUpperCase();
  display = SPECIAL_NAMES[display] ?? display;
  return stroke.alt ? `M-${display}` : display;
}

// Parse a single-stroke binding key ("ctrl+p", "shift+g", "G", "?") for
// display.
export function parseKey(key: string): KeyStroke {
  const parts = key.split("+");
  const name = parts.pop() ?? key;
  // A trailing "+" (the plus key itself) leaves an empty name.
  if (name === "") return { name: "+" };
  const mods = new Set(parts.map((p) => p.toLowerCase()));
  const upper = /^[A-Z]$/.test(name);
  return {
    name: upper ? name.toLowerCase() : name,
    ctrl: mods.has("ctrl") || mods.has("control"),
    shift: upper || mods.has("shift"),
    // The keymap reads all three as the one meta modifier.
    alt: mods.has("alt") || mods.has("meta") || mods.has("option"),
  };
}

// A key as spelled (key-spelling.ts) for display: a sequence's strokes run
// together, as vim writes them ("g,r" -> "gr", "t,S" -> "tS").
export function formatKey(key: string): string {
  return keyStrokes(key)
    .map((stroke) => formatStroke(parseKey(stroke === "comma" ? "," : stroke)))
    .join("");
}

// A binding as the help surfaces see it.
export interface HelpBinding<Ctx = unknown> {
  cmd: Command;
  keys: string;
  desc: string;
  help?: string;
  // The scope whose layer registered the binding.
  scope?: Scope;
  // The key's strokes as spelled ("g,r" -> ["g", "r"]): a sequence's first
  // is its prefix.
  strokes?: string[];
  // An escape sequence (`BindingSpec.escape`): it works only while typing.
  escape?: boolean;
  relevant?: (ctx: Ctx) => boolean;
  label?: (ctx: Ctx) => string | null | undefined;
}

/**
 * Bindings reachable from `focused` (the current focus when omitted), in
 * dispatch order: the innermost layer first, then enclosing layers. Every
 * binding is returned, including ones an earlier binding on the same key
 * shadows: which one runs can depend on `relevant`, so shadowing is left to
 * `dropShadowed` after relevance filtering.
 */
export function reachableBindings(
  keymap: AppKeymap,
  focused?: Renderable | null,
): HelpBinding[] {
  const entries = asHelpQuery(() =>
    keymap.getCommandEntries(
      focused === undefined
        ? { visibility: "reachable" }
        : { visibility: "reachable", focused },
    ),
  );
  const result: HelpBinding[] = [];
  for (const entry of entries) {
    for (const binding of entry.bindings) {
      const stroke = binding.sequence[0]?.stroke;
      if (!stroke) continue;
      const attrs = binding.attrs ?? {};
      const spelled =
        typeof attrs.spelled === "string" ? attrs.spelled : undefined;
      const keys = spelled
        ? formatKey(spelled)
        : binding.sequence.map((part) => formatStroke(part.stroke)).join("");
      result.push({
        cmd: entry.command.name,
        keys,
        ...(spelled ? { strokes: keyStrokes(spelled) } : {}),
        ...(attrs.escape === true ? { escape: true } : {}),
        desc: typeof attrs.desc === "string" ? attrs.desc : entry.command.name,
        help: typeof attrs.help === "string" ? attrs.help : undefined,
        scope: typeof attrs.scope === "string" ? attrs.scope : undefined,
        relevant:
          typeof attrs.relevant === "function"
            ? (attrs.relevant as (ctx: unknown) => boolean)
            : undefined,
        label:
          typeof attrs.label === "function"
            ? (attrs.label as (ctx: unknown) => string | null | undefined)
            : undefined,
      });
    }
  }
  return result;
}

// A scope's bindings from the table, formatted for the keyboard-help modal.
export function getScopeBindings<Ctx>(
  table: KeymapTable<Ctx>,
  scope: Scope,
): HelpBinding<Ctx>[] {
  return (table[scope] ?? []).map((spec: BindingSpec<Ctx>) => ({
    cmd: spec.cmd,
    keys: formatKey(spec.key),
    strokes: keyStrokes(spec.key),
    ...(spec.escape ? { escape: true } : {}),
    desc: spec.desc,
    help: spec.help,
    scope,
    relevant: spec.relevant?.bind(spec),
    label: spec.label?.bind(spec),
  }));
}

export interface HelpRow {
  keys: string;
  desc: string;
}

// One row per command, its keys joined in binding order ("j/down"), for the
// keyboard-help modal.
export function mergeByCommand(bindings: HelpBinding[]): HelpRow[] {
  const rows = new Map<Command, HelpRow>();
  for (const binding of bindings) {
    const row = rows.get(binding.cmd);
    if (row) row.keys += `/${binding.keys}`;
    else rows.set(binding.cmd, { keys: binding.keys, desc: binding.desc });
  }
  return [...rows.values()];
}

// Drop bindings whose `relevant` predicate rejects the given context, or
// whose `label` hides them (null). Bindings without either are always
// relevant.
export function filterRelevant<Ctx>(
  bindings: HelpBinding<Ctx>[],
  ctx: Ctx,
): HelpBinding<Ctx>[] {
  return bindings.filter(
    (b) => (b.relevant?.(ctx) ?? true) && b.label?.(ctx) !== null,
  );
}

// The bindings shown in this context, each `desc` replaced by its `label`
// where that gives words: what the which-key popup and footer list.
export function inContext<Ctx>(
  bindings: HelpBinding<Ctx>[],
  ctx: Ctx,
): HelpBinding<Ctx>[] {
  return filterRelevant(bindings, ctx).map((b) => {
    const label = b.label?.(ctx);
    return typeof label === "string" ? { ...b, desc: label } : b;
  });
}

/**
 * Keep the first binding per key, given bindings in dispatch order: an inner
 * layer's key shadows the same key in outer layers. Filter by relevance first.
 * Apps bind one key to several commands whose handlers decline rows they don't
 * apply to, and dispatch falls through those, so an irrelevant binding must not
 * claim the key from the one that would actually run.
 */
export function dropShadowed<Ctx>(
  bindings: HelpBinding<Ctx>[],
): HelpBinding<Ctx>[] {
  const claimed = new Set<string>();
  return bindings.filter((b) => {
    if (claimed.has(b.keys)) return false;
    claimed.add(b.keys);
    return true;
  });
}

export interface HelpItem {
  keys: string;
  text: string;
}

export interface HelpItemOptions {
  // Collapse related commands into a single display (e.g. NAV_DOWN -> "j/k").
  combinedKeys?: Record<string, string>;
  // Commands to skip because they're folded into a combined display.
  skipCommands?: Set<Command>;
  // Sequence prefixes with a label: their sequences show as one item, the
  // prefix and its label ("g go to"), unless only one applies, which then
  // shows itself ("xa archive").
  groups?: KeyGroups;
}

// The framework's default combined displays for the base navigation bindings.
const DEFAULT_COMBINED: Record<string, string> = {
  [BaseCommands.NAV_DOWN]: "j/k",
  [BaseCommands.NAV_TOP]: "g/G",
};

const DEFAULT_SKIP = new Set<Command>([
  BaseCommands.NAV_UP,
  BaseCommands.NAV_BOTTOM,
]);

/**
 * Footer hints: bindings that opt into help, de-duplicated by command (the
 * first, innermost binding wins), with related commands folded into one
 * display.
 */
export function getHelpItems<Ctx>(
  bindings: HelpBinding<Ctx>[],
  options: HelpItemOptions = {},
): HelpItem[] {
  const combinedKeys = { ...DEFAULT_COMBINED, ...options.combinedKeys };
  const skipCommands = options.skipCommands ?? DEFAULT_SKIP;

  const groups = options.groups ?? {};
  const prefixOf = (b: HelpBinding<Ctx>): string | undefined => {
    const first = b.strokes?.[0];
    return b.strokes && b.strokes.length > 1 && first && groups[first]
      ? first
      : undefined;
  };
  const underPrefix = new Map<string, HelpBinding<Ctx>[]>();
  for (const binding of bindings) {
    const prefix = prefixOf(binding);
    if (!prefix) continue;
    const under = underPrefix.get(prefix) ?? [];
    if (!under.some((b) => b.cmd === binding.cmd)) under.push(binding);
    underPrefix.set(prefix, under);
  }

  const seen = new Set<string>();
  const items: HelpItem[] = [];

  for (const binding of bindings) {
    const prefix = prefixOf(binding);
    if (prefix) {
      if (seen.has(`prefix:${prefix}`)) continue;
      seen.add(`prefix:${prefix}`);
      const under = underPrefix.get(prefix) ?? [];
      const only = under.length === 1 ? under[0] : undefined;
      items.push(
        only
          ? { keys: only.keys, text: only.help ?? only.desc }
          : { keys: formatKey(prefix), text: groups[prefix] ?? prefix },
      );
      continue;
    }
    if (!binding.help) continue;
    if (seen.has(binding.cmd) || skipCommands.has(binding.cmd)) continue;
    seen.add(binding.cmd);
    items.push({
      keys: combinedKeys[binding.cmd] ?? binding.keys,
      text: binding.help,
    });
  }

  return items;
}
