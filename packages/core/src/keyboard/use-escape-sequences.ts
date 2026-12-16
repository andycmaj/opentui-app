// The setup every escape-sequence hook shares: the scope's sequences from the
// live table and a holder timed by `escapeMs`. Each hook keeps its own
// intercept, since what a held letter means differs (typed into an input,
// moved on in a list, owed to a terminal).

import {
  useKeymap,
  useKeymapTable,
  useKeyTiming,
  type AppKeymap,
} from "./keymap-context";
import type { KeymapTable, Scope } from "./keymap";
import { EscapeSequences, type EscapeKey } from "./escape-sequence";
import { escapeLetters } from "./key-spelling";

// A scope's escape sequences, as two letters each.
export function escapeKeys(table: KeymapTable, scope: Scope): EscapeKey[] {
  return (table[scope] ?? []).flatMap((spec) => {
    const letters = spec.escape ? escapeLetters(spec.key) : null;
    return letters ? [{ letters, cmd: spec.cmd }] : [];
  });
}

export interface EscapeSetup<T> {
  keymap: AppKeymap;
  table: KeymapTable;
  held: EscapeSequences<T>;
  // Whether the scope has any sequence at all.
  any: boolean;
}

// `onFlush` gets a held letter's payload back when it turns out not to be a
// sequence. `active` turns the sequences off for now without unmounting.
export function useEscapeSequences<T>(
  scope: Scope,
  onFlush: (payload: T) => void,
  active: () => boolean = () => true,
): EscapeSetup<T> {
  const keymap = useKeymap();
  const table = useKeymapTable();
  const timing = useKeyTiming();
  const escapes = escapeKeys(table, scope);
  const held = new EscapeSequences<T>(
    () => (active() ? escapes : []),
    () => timing.escapeMs,
    onFlush,
  );
  return { keymap, table, held, any: escapes.length > 0 };
}
