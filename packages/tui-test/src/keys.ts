// Playwright-style key names -> what `tmux send-keys` takes.
//
// A test author writes `press("Control+c")` or `press("ArrowDown")`, the way
// they would in Playwright; tmux wants `C-c` and `Down`. A single printable
// character is sent literally, so "?" or ";" never get read as a tmux key
// name or command separator.

const segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });

function isOneCharacter(text: string): boolean {
  const it = segmenter.segment(text)[Symbol.iterator]();
  return !it.next().done && it.next().done === true;
}

export interface TmuxKey {
  readonly keys: string;
  readonly literal: boolean;
}

const NAMED: Readonly<Record<string, string>> = {
  enter: "Enter",
  return: "Enter",
  escape: "Escape",
  esc: "Escape",
  tab: "Tab",
  backspace: "BSpace",
  delete: "DC",
  insert: "IC",
  space: "Space",
  arrowup: "Up",
  arrowdown: "Down",
  arrowleft: "Left",
  arrowright: "Right",
  up: "Up",
  down: "Down",
  left: "Left",
  right: "Right",
  home: "Home",
  end: "End",
  pageup: "PPage",
  pagedown: "NPage",
};

const MODIFIERS: Readonly<Record<string, "C" | "M" | "S">> = {
  control: "C",
  ctrl: "C",
  alt: "M",
  meta: "M",
  option: "M",
  shift: "S",
};

function namedKey(name: string): string | undefined {
  const lower = name.toLowerCase();
  const named = NAMED[lower];
  if (named !== undefined) return named;
  const fn = /^f([1-9]|1[0-2])$/.exec(lower);
  return fn ? `F${fn[1]}` : undefined;
}

export class UnknownKeyError extends Error {
  constructor(key: string, reason?: string) {
    super(
      reason === undefined
        ? `unknown key "${key}": use a single character, a name such as Enter, Escape, Tab, ArrowDown, PageUp, F5, or a chord such as Control+c`
        : `key "${key}": ${reason}`,
    );
    this.name = "UnknownKeyError";
  }
}

export function toTmuxKey(key: string): TmuxKey {
  if (isOneCharacter(key)) return { keys: key, literal: true };

  // "+" alone is a character, and "Control++" ends in one.
  const parts = key.endsWith("++")
    ? [...key.slice(0, -2).split("+"), "+"]
    : key.split("+");
  const base = parts.pop();
  if (base === undefined || base === "") throw new UnknownKeyError(key);

  const mods = new Set<"C" | "M" | "S">();
  for (const part of parts) {
    const mod = MODIFIERS[part.toLowerCase()];
    if (mod === undefined) throw new UnknownKeyError(key);
    mods.add(mod);
  }

  const named = namedKey(base);
  if (named === undefined && !isOneCharacter(base))
    throw new UnknownKeyError(key);

  if (mods.size === 0)
    return { keys: named ?? base, literal: named === undefined };

  // tmux spells Shift+Tab as its own key, and Shift on a letter is the
  // uppercase letter: `S-j` is not what a terminal sends for Shift+j.
  if (mods.has("S") && named === "Tab" && mods.size === 1)
    return { keys: "BTab", literal: false };
  let target = named ?? base;
  if (mods.has("S") && named === undefined) {
    // Shift on a digit or punctuation depends on the keyboard layout
    // (Shift+1 is "!" only on US layouts); say the character instead.
    if (base.toUpperCase() === base.toLowerCase()) {
      throw new UnknownKeyError(
        key,
        'Shift applies to letters only; press the shifted character itself, such as "!"',
      );
    }
    mods.delete("S");
    target = base.toUpperCase();
    if (mods.size === 0) return { keys: target, literal: true };
  }

  const prefix = (["C", "M", "S"] as const)
    .filter((m) => mods.has(m))
    .map((m) => `${m}-`)
    .join("");
  return { keys: `${prefix}${target}`, literal: false };
}
