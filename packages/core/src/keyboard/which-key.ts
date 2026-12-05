// What the which-key popup lists for a pending sequence: the next keys from
// the bindings reachable here, each a command or a group of further keys,
// relevant to the app's help context.

import type { KeyGroups } from "./keymap";
import {
  dropShadowed,
  filterRelevant,
  formatKey,
  type HelpBinding,
} from "./keymap-utils";
import { keyStrokes } from "./key-spelling";

export interface WhichKeyEntry {
  // The next key, for display.
  key: string;
  // The command's description, or the group's label.
  desc: string;
  // More keys follow it.
  group: boolean;
}

export function whichKeyEntries<Ctx>(
  reachable: HelpBinding<Ctx>[],
  pending: string,
  groups: KeyGroups,
  ctx?: Ctx,
): WhichKeyEntry[] {
  if (!pending) return [];
  const typed = keyStrokes(pending);
  const live = ctx === undefined ? reachable : filterRelevant(reachable, ctx);
  const entries: WhichKeyEntry[] = [];
  const seen = new Set<string>();
  for (const b of dropShadowed(live)) {
    const strokes = b.strokes;
    if (b.escape || !strokes || strokes.length <= typed.length) continue;
    if (typed.some((stroke, i) => strokes[i] !== stroke)) continue;
    const next = strokes[typed.length] ?? "";
    if (seen.has(next)) continue;
    seen.add(next);
    const group = strokes.length > typed.length + 1;
    const prefix = [...typed, next].join(",");
    entries.push({
      key: formatKey(next),
      desc: group ? (groups[prefix] ?? "more") : b.desc,
      group,
    });
  }
  return entries;
}
