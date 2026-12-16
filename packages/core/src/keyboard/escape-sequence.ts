// Escape sequences: two plain letters typed fast (vim's jk) that leave a text
// input or an attached terminal, where every other letter is text. The engine
// never sees them: a sequence there would swallow its first letter. The
// first letter is held instead. A terminal gets it once the window has
// passed or the next key is not the second half; an input types it at once
// and takes it back out when the sequence fires.

import type { Renderable } from "@opentui/core";

export interface EscapeKey {
  // The two letters, "kj".
  letters: string;
  cmd: string;
}

export interface KeyLike {
  name: string;
  ctrl: boolean;
  meta: boolean;
  shift: boolean;
  option?: boolean;
  super?: boolean;
  eventType?: string;
}

// Whether focus is on the target or anything inside it.
export function isWithin(node: Renderable | null, target: Renderable): boolean {
  for (let n: Renderable | null = node; n; n = n.parent) {
    if (n === target) return true;
  }
  return false;
}

// A key's release (kitty protocol) neither starts nor breaks a sequence.
export const isRelease = (k: KeyLike): boolean => k.eventType === "release";

// The plain letter a key types, or null for anything modified or special.
export function plainLetter(k: KeyLike): string | null {
  if (k.ctrl || k.meta || k.shift || k.option || k.super) return null;
  return /^[a-z]$/.test(k.name) ? k.name : null;
}

// fire: the sequence is done; `held` is what its first letter carried.
export type EscapeStep<T> =
  | { step: "fire"; cmd: string; held: T }
  | { step: "held" }
  | { step: "pass" };

// `T` is what was held with the first letter (a terminal's key event);
// `replay` gets it back, in order, when it turns out not to be a sequence:
// before `feed` returns, or on the timer.
export class EscapeSequences<T> {
  private held: { letter: string; payload: T; at: number } | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(
    private readonly keys: () => EscapeKey[],
    private readonly windowMs: () => number,
    private readonly replay: (payload: T) => void,
    private readonly now: () => number = Date.now,
  ) {}

  feed(letter: string | null, payload: T): EscapeStep<T> {
    const keys = this.keys();
    const ms = this.windowMs();
    const held = this.held;
    this.clear();
    const at = this.now();
    if (held && letter && at - held.at <= ms) {
      const hit = keys.find((k) => k.letters === held.letter + letter);
      if (hit) return { step: "fire", cmd: hit.cmd, held: held.payload };
    }
    if (held) this.replay(held.payload);
    if (letter && keys.some((k) => k.letters[0] === letter)) {
      this.held = { letter, payload, at };
      this.timer = setTimeout(() => this.flush(), ms);
      return { step: "held" };
    }
    return { step: "pass" };
  }

  // Lets a held letter go now (focus moved on, the host unmounted).
  flush(): void {
    const held = this.held;
    this.clear();
    if (held) this.replay(held.payload);
  }

  // Forgets a held letter without replaying it.
  drop(): void {
    this.clear();
  }

  private clear(): void {
    this.held = null;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = undefined;
    }
  }
}
