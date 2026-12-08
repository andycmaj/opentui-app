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

// Columns the popup's frame adds around its rows: border and padding on each
// side, and the gap between a key and its words.
const WHICH_KEY_FRAME = 2 + 2 + 2;

// The popup's full width for these entries, frame included: what placing it
// from the left needs, since a left-placed popup has to know when it would
// run off the right edge.
export function whichKeyWidth(entries: WhichKeyEntry[]): number {
  const keys = Math.max(1, ...entries.map((e) => e.key.length));
  const words = Math.max(
    0,
    ...entries.map((e) => e.desc.length + (e.group ? 1 : 0)),
  );
  return keys + words + WHICH_KEY_FRAME;
}

// The popup's left column: where it was asked to go, pulled back left when the
// terminal is too narrow to hold it there, never past column 0 (a popup wider
// than the screen is clipped on the right).
export function whichKeyLeft(
  wanted: number,
  popupWidth: number,
  screenWidth: number,
): number {
  return Math.max(0, Math.min(wanted, screenWidth - popupWidth));
}
