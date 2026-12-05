// A text input's escape sequences (`BindingSpec.escape` in its scope, "k,j"):
// the input types the first letter at once, so a lone k never waits, and
// takes it back out when the second follows within the escape window. Ahead
// of every layer, like a terminal's passthrough.

import { onCleanup } from "solid-js";
import type { TextareaRenderable } from "@opentui/core";
import { useKeymap, useKeymapTable, useKeyTiming } from "./keymap-context";
import type { Scope } from "./keymap";
import { EscapeSequences, isRelease, plainLetter } from "./escape-sequence";
import { escapeKeys } from "./use-key-passthrough";

export interface InputEscapesOptions {
  // Whether they apply now. Default: always.
  enabled?: () => boolean;
  // After the typed letter is taken back out (the input's value changed).
  onRetract?: () => void;
}

export function useInputEscapes(
  scope: Scope,
  input: () => TextareaRenderable | null | undefined,
  options: InputEscapesOptions = {},
): void {
  const keymap = useKeymap();
  const timing = useKeyTiming();
  const escapes = escapeKeys(useKeymapTable(), scope);
  if (escapes.length === 0) return;
  const held = new EscapeSequences<string>(
    () => escapes,
    () => timing.escapeMs,
    () => {},
  );
  const stop = keymap.intercept("key", (ctx) => {
    const field = input();
    if (!field?.focused || options.enabled?.() === false) return held.drop();
    if (isRelease(ctx.event)) return;
    const letter = plainLetter(ctx.event);
    const fed = held.feed(letter, letter ?? "");
    if (fed.step !== "fire") return;
    ctx.consume({ preventDefault: true, stopPropagation: true });
    const at = field.cursorOffset;
    if (at > 0 && field.plainText.slice(at - 1, at) === fed.held) {
      field.deleteCharBackward();
      options.onRetract?.();
    }
    keymap.dispatchCommand(fed.cmd, { focused: field });
  });
  onCleanup(() => {
    stop();
    held.drop();
  });
}
