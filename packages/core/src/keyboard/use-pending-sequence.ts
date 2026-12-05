// The keys of a sequence typed so far, as spelled ("g", "t,S"), or "" when
// none is pending. The footer shows it at once; the which-key popup waits.

import { createSignal, onCleanup, type Accessor } from "solid-js";
import type { KeySequencePart } from "@opentui/keymap";
import { useKeymap } from "./keymap-context";

export function spelledSequence(parts: readonly KeySequencePart[]): string {
  return parts.map((part) => part.display).join(",");
}

export function usePendingSequence(): Accessor<string> {
  const keymap = useKeymap();
  const [pending, setPending] = createSignal(
    spelledSequence(keymap.getPendingSequence()),
  );
  onCleanup(
    keymap.on("pendingSequence", (parts) => setPending(spelledSequence(parts))),
  );
  return pending;
}
