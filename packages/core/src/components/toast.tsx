// The toasts, top-center over everything: the newest error (wrapped, never
// cut) with how to dismiss it and how many wait under it, then the passing
// info toast. Esc dismisses an error through a `toast` layer that exists only
// while one is up, above every pane and modal, so that Esc does nothing else.
// A key passthrough (useKeyPassthrough) runs ahead of every layer, so a pane
// forwarding keys elsewhere still gets Esc; such apps say so via dismissHint.

import { Show, type Accessor } from "solid-js";
import { useTerminalDimensions } from "@opentui/solid";
import { useTheme } from "../theme";
import { contrastingForeground } from "../theme/color";
import { useToast, type ErrorToast, type InfoToast } from "../context/toast";
import { BaseCommands } from "../keyboard/commands";
import { toastBindings } from "../keyboard/keymap";
import { useKeymapTable } from "../keyboard/keymap-context";
import { MODAL_PRIORITY, useScope } from "../keyboard/use-scope";

const INFO_WIDTH = 30;
const ERROR_WIDTH = 72;
// Above a modal's layer: an error over the palette goes before the palette.
export const TOAST_PRIORITY = MODAL_PRIORITY + 100;

const DEFAULT_HINT = "esc dismiss";

export interface ToastProps {
  // How to dismiss, shown under the error. Defaults to "esc dismiss"; an app
  // whose focused pane swallows Esc says what to press first.
  dismissHint?: string;
}

function DismissKey() {
  const toasts = useToast();
  const table = useKeymapTable();
  useScope(
    "toast",
    { [BaseCommands.TOAST_DISMISS]: () => toasts.dismissError() },
    {
      priority: TOAST_PRIORITY,
      bindings: table.toast ? [] : toastBindings,
    },
  );
  return null;
}

export function errorHint(
  error: ErrorToast,
  waiting: number,
  dismissHint: string = DEFAULT_HINT,
): string {
  const parts = [dismissHint];
  if (error.times > 1) {
    parts.unshift(`×${error.times}`);
  }
  if (waiting > 0) {
    parts.push(`${waiting} more`);
  }
  return parts.join(" · ");
}

export function Toast(props: ToastProps) {
  const theme = useTheme();
  const toasts = useToast();
  const dims = useTerminalDimensions();
  const width = (): number =>
    Math.max(20, Math.min(ERROR_WIDTH, dims().width - 4));
  const errorBg = (): string => theme.error ?? theme.primary ?? "#e06c75";
  const infoBg = (): string => theme.primary ?? "#fab283";
  const newest = (): ErrorToast | null => toasts.errors().at(-1) ?? null;

  return (
    <>
      <Show when={newest()}>
        <DismissKey />
      </Show>
      <Show when={newest() || toasts.info()}>
        <box
          position="absolute"
          top={1}
          left="50%"
          marginLeft={-Math.floor(width() / 2)}
          width={width()}
          flexDirection="column"
          alignItems="center"
          gap={1}
        >
          <Show when={newest()}>
            {(error: Accessor<ErrorToast>) => (
              <box
                width={width()}
                padding={1}
                flexDirection="column"
                backgroundColor={errorBg()}
              >
                <text wrapMode="word" fg={contrastingForeground(errorBg())}>
                  {error().message}
                </text>
                <text fg={contrastingForeground(errorBg())}>
                  {errorHint(
                    error(),
                    toasts.errors().length - 1,
                    props.dismissHint,
                  )}
                </text>
              </box>
            )}
          </Show>
          <Show when={toasts.info()}>
            {(info: Accessor<InfoToast>) => (
              <box width={INFO_WIDTH} padding={1} backgroundColor={infoBg()}>
                <text wrapMode="word" fg={contrastingForeground(infoBg())}>
                  {info().message}
                </text>
              </box>
            )}
          </Show>
        </box>
      </Show>
    </>
  );
}
