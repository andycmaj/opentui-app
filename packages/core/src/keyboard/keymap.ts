// Declarative keybinding types and the framework's base bindings.
//
// An app's keymap is a table from scope to bindings. A scope names a keymap
// layer: "app" for bindings that apply anywhere in the pane layout, a pane id
// ("tree", "content", ...) for bindings active while focus is within that pane.
// Components register the handlers for a scope with `useScope`; the table stays
// the single place a binding (and its help text) is described.

import { BaseCommands, ModalCommands, type Command } from "./commands";

export type Scope = string;

// `Ctx` is the app's help context (e.g. the selected item), consumed only by
// `relevant` and `label`. It defaults to `unknown` so framework code can accept any app's
// table.
export interface BindingSpec<Ctx = unknown> {
  // A chord ("ctrl+p"), a single key ("j", "return", "F": an upper-case
  // letter is the shifted one) or a sequence ("g,r"). See key-spelling.ts.
  key: string;
  cmd: Command;
  desc: string;
  // When set, the binding is shown in the footer/palette with this label.
  help?: string;
  // When set, the binding is only shown in the footer/help while this returns
  // true. It never gates dispatch. Method syntax keeps `BindingSpec<Ctx>`
  // assignable to `BindingSpec`.
  relevant?(ctx: Ctx): boolean;
  // Words read from the context each time the binding is shown, for a label
  // that follows the app's state (the title of the link a digit opens). A
  // string replaces `desc` in the which-key popup and the footer; null hides
  // the binding there, as `relevant` returning false would; undefined keeps
  // `desc`. Like `relevant`, it never gates dispatch.
  label?(ctx: Ctx): string | null | undefined;
  // A two-letter sequence ("k,j") that works in a focused text input or an
  // attached terminal, where its first letter is held for the escape
  // window. Never dispatched by the engine.
  escape?: boolean;
  // A key that types (a letter, space) is off while a text input has focus,
  // so the input gets it. Set to keep it on there; the handler then decides.
  typing?: boolean;
}

export type KeymapTable<Ctx = unknown> = Record<Scope, BindingSpec<Ctx>[]>;

// Labels for sequence prefixes, as spelled: { g: "go to", "t": "task" }. The
// footer shows a labeled prefix in place of its sequences, and the which-key
// popup marks it as a group.
export type KeyGroups = Record<string, string>;

// How long the keyboard waits, in ms.
export interface KeyTiming {
  // An escape sequence's second letter (`BindingSpec.escape`).
  escapeMs: number;
  // Before the which-key popup shows a pending sequence's next keys.
  whichKeyMs: number;
  // Before a key that both runs a command and starts a sequence runs its
  // command, when no second key comes.
  sequenceMs: number;
}

export const DEFAULT_KEY_TIMING: KeyTiming = {
  escapeMs: 180,
  whichKeyMs: 300,
  sequenceMs: 1000,
};

// App-level bindings common to every app built on the framework.
export const baseAppBindings: BindingSpec[] = [
  { key: "ctrl+p", cmd: BaseCommands.PALETTE_OPEN, desc: "palette" },
  {
    key: ":",
    cmd: BaseCommands.PALETTE_OPEN,
    desc: "command palette",
    help: "commands",
  },
  { key: "q", cmd: BaseCommands.APP_QUIT, desc: "quit" },
  { key: "ctrl+c", cmd: BaseCommands.APP_QUIT, desc: "quit" },
  { key: "ctrl+e", cmd: BaseCommands.SIDEBAR_TOGGLE, desc: "sidebar" },
  { key: "tab", cmd: BaseCommands.FOCUS_NEXT, desc: "switch" },
  {
    key: "?",
    cmd: BaseCommands.HELP_OPEN,
    desc: "keyboard help",
    help: "help",
  },
];

// The `toast` scope: its layer exists only while an error toast is up, above
// every pane and modal, so Esc dismisses the error and does nothing else. The
// Toast component falls back to these when the app's table has no `toast`
// entry; list them there to rebind the key or show it in help.
export const toastBindings: BindingSpec[] = [
  {
    key: "escape",
    cmd: BaseCommands.TOAST_DISMISS,
    desc: "dismiss the error (the newest, one at a time)",
    help: "dismiss",
  },
];

// Standard vim-style navigation (j/k, arrows, g/G, PgUp/PgDn). Every navigable
// pane in an app typically shares these.
export function navBindings(): BindingSpec[] {
  return [
    { key: "j", cmd: BaseCommands.NAV_DOWN, desc: "down" },
    { key: "down", cmd: BaseCommands.NAV_DOWN, desc: "down" },
    { key: "k", cmd: BaseCommands.NAV_UP, desc: "up" },
    { key: "up", cmd: BaseCommands.NAV_UP, desc: "up" },
    { key: "g", cmd: BaseCommands.NAV_TOP, desc: "top" },
    { key: "shift+g", cmd: BaseCommands.NAV_BOTTOM, desc: "bottom" },
    { key: "pageup", cmd: BaseCommands.SCROLL_PAGEUP, desc: "pgup" },
    { key: "pagedown", cmd: BaseCommands.SCROLL_PAGEDOWN, desc: "pgdn" },
  ];
}

// Movement for list-style modals. Only non-printing keys, so a filter input
// inside the modal still receives every typed character. No ctrl+j/k: inside
// tmux they are the newline byte and vim-tmux-navigator's.
export const modalNavBindings: BindingSpec[] = [
  { key: "up", cmd: ModalCommands.MODAL_UP, desc: "up" },
  { key: "down", cmd: ModalCommands.MODAL_DOWN, desc: "down" },
  { key: "return", cmd: ModalCommands.MODAL_SELECT, desc: "select" },
];
