// The which-key popup: once a sequence has been pending for the keymap's
// `whichKeyMs`, the keys that can follow it here, above the footer: at the
// bottom right by default, or from a `left` column. It waits for a key; Esc
// gives the sequence up, Backspace steps back (KeymapProvider).

import {
  createEffect,
  createSignal,
  For,
  on,
  onCleanup,
  Show,
  type Accessor,
} from "solid-js";
import { useTerminalDimensions } from "@opentui/solid";
import { useTheme } from "../theme";
import {
  useKeyGroups,
  useKeymap,
  useKeyTiming,
} from "../keyboard/keymap-context";
import { usePendingSequence } from "../keyboard/use-pending-sequence";
import { formatKey, reachableBindings } from "../keyboard/keymap-utils";
import {
  whichKeyEntries,
  whichKeyLeft,
  whichKeyWidth,
} from "../keyboard/which-key";

export interface WhichKeyProps<Ctx> {
  // The app's help context, for each binding's `relevant` and `label`.
  ctx?: Accessor<Ctx>;
  // Per prefix ({ l: "no links" }): a muted line shown when keys follow the
  // prefix here but none is relevant now, in place of no popup.
  empty?: Record<string, string>;
  // Rows above the bottom edge (the footer's height).
  bottom?: number;
  // Columns in from the right edge, when `left` is not given. Default 2.
  right?: number;
  // The column the popup's left edge starts at, for an app that wants it
  // beside a sidebar rather than at the right. Pulled back left when the
  // terminal is too narrow to hold it there; wins over `right`.
  left?: number;
}

export function WhichKey<Ctx>(props: WhichKeyProps<Ctx>) {
  const theme = useTheme();
  const keymap = useKeymap();
  const groups = useKeyGroups();
  const timing = useKeyTiming();
  const pending = usePendingSequence();
  const dims = useTerminalDimensions();
  const [shown, setShown] = createSignal("");

  createEffect(
    on(pending, (seq) => {
      setShown("");
      if (!seq) return;
      const timer = setTimeout(() => setShown(seq), timing.whichKeyMs);
      onCleanup(() => clearTimeout(timer));
    }),
  );

  // Asked of the real focus each time it shows: the keys that would run.
  const entries = () =>
    whichKeyEntries<unknown>(
      reachableBindings(keymap),
      shown(),
      groups,
      props.ctx?.(),
      { empty: props.empty },
    );
  const keyWidth = () =>
    Math.max(1, ...entries().map((entry) => entry.key.length));
  const left = () =>
    props.left === undefined
      ? undefined
      : whichKeyLeft(props.left, whichKeyWidth(entries()), dims().width);

  return (
    <Show when={shown() && entries().length > 0}>
      <box
        position="absolute"
        left={left()}
        right={left() === undefined ? (props.right ?? 2) : undefined}
        bottom={props.bottom ?? 2}
        flexDirection="column"
        border
        borderColor={theme.borderActive ?? theme.primary}
        backgroundColor={theme.contentPane}
        paddingLeft={1}
        paddingRight={1}
        title={` ${formatKey(shown())} `}
      >
        <For each={entries()}>
          {(entry) => (
            <box flexDirection="row">
              <text fg={theme.primary}>{entry.key.padEnd(keyWidth())}</text>
              <text
                fg={
                  entry.hint
                    ? (theme.textMuted ?? theme.text)
                    : entry.group
                      ? (theme.accent ?? theme.primary)
                      : theme.text
                }
              >
                {`  ${entry.group ? "+" : ""}${entry.desc}`}
              </text>
            </box>
          )}
        </For>
      </box>
    </Show>
  );
}
