// Creates the app's @opentui/keymap engine and provides it, together with the
// app's declarative binding table, to the framework's shell components
// (Footer, KeyboardHelp, Modal) and to useScope.

import { createContext, useContext, type ParentProps } from "solid-js";
import { TextareaRenderable, type CliRenderer } from "@opentui/core";
import { useRenderer } from "@opentui/solid";
import { createDefaultOpenTuiKeymap } from "@opentui/keymap/opentui";
import {
  registerBackspacePopsPendingSequence,
  registerEscapeClearsPendingSequence,
  registerNeovimDisambiguation,
} from "@opentui/keymap/addons";
import {
  KeymapProvider as EngineProvider,
  useKeymap,
} from "@opentui/keymap/solid";
import { BaseCommands } from "./commands";
import {
  DEFAULT_KEY_TIMING,
  type KeyGroups,
  type KeymapTable,
  type KeyTiming,
} from "./keymap";
import { keyStrokes, strokeInput } from "./key-spelling";

export { useKeymap };
export type AppKeymap = ReturnType<typeof useKeymap>;

interface KeymapSettings {
  table: KeymapTable;
  groups: KeyGroups;
  timing: KeyTiming;
}

const KeymapTableContext = createContext<KeymapSettings>();

// True while a help query runs. Not keymap data: setting that notifies the
// keymap's state listeners, which re-run the help query.
let helpQuery = false;

export function asHelpQuery<T>(query: () => T): T {
  const was = helpQuery;
  helpQuery = true;
  try {
    return query();
  } finally {
    helpQuery = was;
  }
}

// A text input has focus: keys that type belong to it.
export function textInputFocused(renderer: CliRenderer): boolean {
  return renderer.currentFocusedRenderable instanceof TextareaRenderable;
}

// Copies the framework's binding fields into binding attrs so help queries can
// read them back off `getCommandEntries`, and keeps a key that types from
// dispatching while a text input has focus.
function registerFrameworkFields(
  keymap: AppKeymap,
  renderer: CliRenderer,
): void {
  keymap.registerBindingFields({
    // A help query (`reachableBindings`) asks what a pane offers, whatever
    // has focus, so the guard stands aside for it.
    typingGuard(value, ctx) {
      if (value !== true) return;
      ctx.activeWhen(() => helpQuery || !textInputFocused(renderer));
    },
    escape(value, ctx) {
      if (value === true) ctx.attr("escape", true);
    },
    help(value, ctx) {
      if (typeof value === "string") ctx.attr("help", value);
    },
    scope(value, ctx) {
      if (typeof value === "string") ctx.attr("scope", value);
    },
    spelled(value, ctx) {
      if (typeof value === "string") ctx.attr("spelled", value);
    },
    relevant(value, ctx) {
      if (typeof value === "function") ctx.attr("relevant", value);
    },
  });
}

// Apps bind quit in a focus-within layer, so if a focus bug leaves nothing
// focused every layer goes dead and the app can only be killed. Run quit for
// its keys only then: after dispatch, unhandled, with no focused renderable.
// A global ctrl+c layer would be wrong, since it would beat an attached
// terminal (useKeyPassthrough) or a focused input to the key.
function installQuitFallback(keymap: AppKeymap, table: KeymapTable): void {
  const quitKeys = Object.values(table)
    .flat()
    .filter((spec) => spec.cmd === BaseCommands.APP_QUIT)
    .map((spec) => keymap.createKeyMatcher(spec.key));
  if (quitKeys.length === 0) return;

  keymap.intercept("key:after", (ctx) => {
    if (ctx.handled || ctx.focused !== null) return;
    if (!quitKeys.some((matches) => matches(ctx.event))) return;
    // runCommand reaches commands in inactive layers, which the app's quit
    // handler is while nothing holds focus.
    if (keymap.runCommand(BaseCommands.APP_QUIT).ok) {
      ctx.consume({ preventDefault: true, stopPropagation: true });
    }
  });
}

// Reads a whole key as spelled (key-spelling.ts), ahead of the engine's own
// parser, so "f,1" is f then 1 and "F" is shift+f.
function registerSpelledKeys(keymap: AppKeymap): void {
  keymap.prependBindingParser((ctx) => {
    if (ctx.index !== 0) return undefined;
    return {
      parts: keyStrokes(ctx.input).map((stroke) =>
        ctx.parseObjectKey(strokeInput(stroke), { display: stroke }),
      ),
      nextIndex: ctx.input.length,
    };
  });
}

export interface KeymapProviderProps {
  keymap: KeymapTable;
  groups?: KeyGroups;
  timing?: Partial<KeyTiming>;
}

// Read once: the engine compiles the table's keys when each scope registers.
export function KeymapProvider(props: ParentProps<KeymapProviderProps>) {
  const renderer = useRenderer();
  const keymap = createDefaultOpenTuiKeymap(renderer);
  const timing = { ...DEFAULT_KEY_TIMING, ...props.timing };
  registerSpelledKeys(keymap);
  registerFrameworkFields(keymap, renderer);
  // A pending sequence waits for its next key (the which-key popup lists
  // them); Esc gives it up and Backspace steps back.
  registerEscapeClearsPendingSequence(keymap);
  registerBackspacePopsPendingSequence(keymap);
  registerNeovimDisambiguation(keymap, { timeoutMs: timing.sequenceMs });
  installQuitFallback(keymap, props.keymap);
  const settings: KeymapSettings = {
    table: props.keymap,
    groups: props.groups ?? {},
    timing,
  };

  return (
    <EngineProvider keymap={keymap}>
      <KeymapTableContext.Provider value={settings}>
        {props.children}
      </KeymapTableContext.Provider>
    </EngineProvider>
  );
}

function useSettings(): KeymapSettings {
  const settings = useContext(KeymapTableContext);
  if (!settings) {
    throw new Error("useKeymapTable must be used within a KeymapProvider");
  }
  return settings;
}

export function useKeymapTable(): KeymapTable {
  return useSettings().table;
}

export function useKeyGroups(): KeyGroups {
  return useSettings().groups;
}

export function useKeyTiming(): KeyTiming {
  return useSettings().timing;
}
