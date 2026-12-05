// Hands every key to a raw handler while focus is within a target, ahead of
// all keymap layers (including the app's). For panes that embed something that
// owns the keyboard, like a terminal. Keys bound in the scope's own table entry
// are let through to normal dispatch, so a pane can keep an escape chord (and
// have it show in the footer and help) while swallowing everything else.
// The scope's escape sequences (`BindingSpec.escape`, "k,j") are held here:
// their first letter reaches the handler only once the escape window has
// passed or the next key is not their second half.

import { onCleanup } from "solid-js";
import type { KeyEvent, Renderable } from "@opentui/core";
import { useRenderer } from "@opentui/solid";
import { useKeymap, useKeymapTable, useKeyTiming } from "./keymap-context";
import type { KeymapTable, Scope } from "./keymap";
import {
  EscapeSequences,
  isRelease,
  plainLetter,
  type EscapeKey,
} from "./escape-sequence";
import { escapeLetters } from "./key-spelling";

export interface KeyPassthroughOptions {
  target: () => Renderable | null | undefined;
  // Pause passthrough without unmounting, e.g. while a session is detached.
  enabled?: () => boolean;
  // Whether the scope's escape sequences apply now (a terminal whose program
  // wants every j and k at once says no). Default: always.
  escapes?: () => boolean;
}

export interface KeyPassthrough {
  // Sends a held escape letter on now (before a paste, when escapes turn
  // off).
  flush(): void;
}

// A scope's escape sequences, as two letters each.
export function escapeKeys(table: KeymapTable, scope: Scope): EscapeKey[] {
  return (table[scope] ?? []).flatMap((spec) => {
    const letters = spec.escape ? escapeLetters(spec.key) : null;
    return letters ? [{ letters, cmd: spec.cmd }] : [];
  });
}

function isWithin(node: Renderable | null, target: Renderable): boolean {
  for (let n: Renderable | null = node; n; n = n.parent) {
    if (n === target) return true;
  }
  return false;
}

export function useKeyPassthrough(
  scope: Scope,
  onKey: (event: KeyEvent) => void,
  options: KeyPassthroughOptions,
): KeyPassthrough {
  const renderer = useRenderer();
  const keymap = useKeymap();
  const table = useKeymapTable();
  const timing = useKeyTiming();
  const reserved = (table[scope] ?? [])
    .filter((spec) => !spec.escape)
    .map((spec) => keymap.createKeyMatcher(spec.key));
  const escapes = escapeKeys(table, scope);
  const held = new EscapeSequences<KeyEvent>(
    () => (options.escapes?.() === false ? [] : escapes),
    () => timing.escapeMs,
    onKey,
  );

  const stop = keymap.intercept("key", (ctx) => {
    const target = options.target();
    if (!target || options.enabled?.() === false) return held.flush();
    if (!isWithin(renderer.currentFocusedRenderable, target)) {
      return held.flush();
    }
    if (reserved.some((matches) => matches(ctx.event))) {
      held.flush();
      return;
    }
    ctx.consume({ preventDefault: true, stopPropagation: true });
    if (isRelease(ctx.event)) return onKey(ctx.event);
    const fed = held.feed(plainLetter(ctx.event), ctx.event);
    if (fed.step === "fire") {
      keymap.dispatchCommand(fed.cmd, { focused: target });
      return;
    }
    if (fed.step === "pass") onKey(ctx.event);
  });
  onCleanup(() => {
    stop();
    held.flush();
  });
  return { flush: () => held.flush() };
}
