// True while a help query runs, so the typing guard (keymap-context.tsx)
// stands aside: a help query asks what a pane offers, whatever has focus.
// Not keymap data: setting that notifies the keymap's state listeners, which
// re-run the help query. Plain .ts, so keymap-utils.ts loads without JSX.

let helpQuery = false;

export function inHelpQuery(): boolean {
  return helpQuery;
}

export function asHelpQuery<T>(query: () => T): T {
  const was = helpQuery;
  helpQuery = true;
  try {
    return query();
  } finally {
    helpQuery = was;
  }
}
