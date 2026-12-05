// How an app spells a binding's key, and its translation to @opentui/keymap.
//
// Three forms, any of which can bind any command:
//   chord     "ctrl+\\", "alt+j"         a modifier plus a key
//   single    ":", "F", "return"         one key; an upper-case letter is the
//                                        shifted letter, not a modifier
//   sequence  "g,r", "f,1", "k,j"        keys typed one after another
// The comma key itself is spelled "comma". The engine's own parser runs a
// sequence's letters together ("gr") and reads "f1" as the F1 key, so
// KeymapProvider reads them with a parser of its own.

const MODIFIERS = new Set([
  "ctrl",
  "control",
  "shift",
  "alt",
  "meta",
  "option",
  "super",
  "hyper",
]);

// The strokes of a key as spelled: "g,r" -> ["g", "r"]. A lone "," is the
// comma key.
export function keyStrokes(key: string): string[] {
  if (key === ",") return ["comma"];
  return key.split(",").map((part) => part.trim());
}

// The modifiers a stroke holds, lower-cased, and the key it ends on.
function splitStroke(stroke: string): { mods: Set<string>; name: string } {
  if (stroke === "+") return { mods: new Set(), name: "+" };
  const parts = stroke.split("+");
  const last = parts.pop() ?? "";
  // "ctrl++" is ctrl and the plus key.
  const name = last === "" ? "+" : last;
  return { mods: new Set(parts.map((p) => p.toLowerCase())), name };
}

export interface StrokeInput {
  name: string;
  ctrl: boolean;
  shift: boolean;
  meta: boolean;
  super: boolean;
  hyper?: boolean;
}

// One stroke as the engine's key object: "F" is shift+f, "comma" is ",",
// alt and option are meta (as the terminal reports them).
export function strokeInput(stroke: string): StrokeInput {
  const { mods, name } = splitStroke(stroke);
  const upper = /^[A-Z]$/.test(name);
  const key = name === "comma" ? "," : upper ? name.toLowerCase() : name;
  return {
    name: key.length === 1 ? key : key.toLowerCase(),
    ctrl: mods.has("ctrl") || mods.has("control"),
    shift: upper || mods.has("shift"),
    meta: mods.has("meta") || mods.has("alt") || mods.has("option"),
    super: mods.has("super"),
    ...(mods.has("hyper") ? { hyper: true } : {}),
  };
}

// A stroke that types a character into a focused text input: no modifier
// but shift, and one character (or space).
export function isTypingStroke(stroke: string): boolean {
  const { mods, name } = splitStroke(stroke);
  for (const mod of mods) {
    if (mod !== "shift") return false;
  }
  return name.length === 1 || name === "space" || name === "comma";
}

// A key whose first stroke types: in a focused text input it must give way
// to the input, or a sequence's first letter would never be typed.
export function startsWithTypingStroke(key: string): boolean {
  const first = keyStrokes(key)[0];
  return first !== undefined && isTypingStroke(first);
}

// Why a spelled key is not one, or null when it is.
export function keyProblem(key: string): string | null {
  if (key.trim() === "") return "empty key";
  const strokes = keyStrokes(key);
  for (const stroke of strokes) {
    if (stroke === "") return `"${key}" has an empty stroke`;
    const { mods, name } = splitStroke(stroke);
    for (const mod of mods) {
      if (!MODIFIERS.has(mod)) return `"${mod}" is not a modifier`;
    }
    if (name === "") return `"${stroke}" names no key`;
  }
  return null;
}

// An escape sequence: two plain letters, the first held while typing.
export function escapeLetters(key: string): string | null {
  const strokes = keyStrokes(key);
  if (strokes.length !== 2) return null;
  if (!strokes.every((s) => /^[a-z]$/.test(s))) return null;
  return strokes.join("");
}
