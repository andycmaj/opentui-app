// The which-key popup: once a sequence has been pending for the keymap's
// `whichKeyMs`, the keys that can follow it here, bottom-right above the
// footer. It waits for a key; Esc gives the sequence up, Backspace steps
// back (KeymapProvider).

import {
  createEffect,
  createSignal,
  For,
  on,
  onCleanup,
  Show,
  type Accessor,
} from "solid-js";
import { useTheme } from "../theme";
import {
  useKeyGroups,
  useKeymap,
  useKeyTiming,
} from "../keyboard/keymap-context";
import { usePendingSequence } from "../keyboard/use-pending-sequence";
import { formatKey, reachableBindings } from "../keyboard/keymap-utils";
import { whichKeyEntries } from "../keyboard/which-key";

export interface WhichKeyProps<Ctx> {
  // The app's help context, for each binding's `relevant`.
  ctx?: Accessor<Ctx>;
  // Rows above the bottom edge (the footer's height).
  bottom?: number;
}

export function WhichKey<Ctx>(props: WhichKeyProps<Ctx>) {
  const theme = useTheme();
  const keymap = useKeymap();
  const groups = useKeyGroups();
  const timing = useKeyTiming();
  const pending = usePendingSequence();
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
    );
  const keyWidth = () =>
    Math.max(1, ...entries().map((entry) => entry.key.length));

  return (
    <Show when={shown() && entries().length > 0}>
      <box
        position="absolute"
        right={2}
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
                fg={entry.group ? (theme.accent ?? theme.primary) : theme.text}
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
