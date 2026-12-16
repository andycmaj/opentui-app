// A pane's escape sequences (`BindingSpec.escape` in its scope, "k,j") where
// both letters are already movement (a list's k and j). The first letter
// does what it does at once, so a lone k never waits; the second, typed
// within the escape window, is taken and runs the sequence's command
// instead. Ahead of every layer, like a terminal's passthrough. A text input
// focused inside the pane is left alone: its own escapes are
// `useInputEscapes`.

import { onCleanup } from "solid-js";
import type { Renderable } from "@opentui/core";
import { useRenderer } from "@opentui/solid";
import {
  textInputFocused,
  useKeymap,
  useKeymapTable,
  useKeyTiming,
} from "./keymap-context";
import type { Scope } from "./keymap";
import { EscapeSequences, isRelease, plainLetter } from "./escape-sequence";
import { escapeKeys } from "./use-key-passthrough";

export interface PaneEscapesOptions {
  // The pane: its sequences apply while focus is within it.
  target: () => Renderable | null | undefined;
  // Whether they apply now (a terminal attached in the pane owns the keys).
  // Default: always.
  enabled?: () => boolean;
}

function isWithin(node: Renderable | null, target: Renderable): boolean {
  for (let n: Renderable | null = node; n; n = n.parent) {
    if (n === target) return true;
  }
  return false;
}

export function usePaneEscapes(
  scope: Scope,
  options: PaneEscapesOptions,
): void {
  const renderer = useRenderer();
  const keymap = useKeymap();
  const timing = useKeyTiming();
  const escapes = escapeKeys(useKeymapTable(), scope);
  if (escapes.length === 0) return;
  const held = new EscapeSequences<null>(
    () => escapes,
    () => timing.escapeMs,
    () => {},
  );
  const stop = keymap.intercept("key", (ctx) => {
    const target = options.target();
    const focused = renderer.currentFocusedRenderable;
    if (
      !target ||
      options.enabled?.() === false ||
      textInputFocused(renderer) ||
      !isWithin(focused, target)
    ) {
      return held.drop();
    }
    if (isRelease(ctx.event)) return;
    const fed = held.feed(plainLetter(ctx.event), null);
    if (fed.step !== "fire") return;
    ctx.consume({ preventDefault: true, stopPropagation: true });
    keymap.dispatchCommand(fed.cmd, { focused: focused ?? target });
  });
  onCleanup(() => {
    stop();
    held.drop();
  });
}
