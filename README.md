# @andycmaj/opentui-app

An app framework + design library for [`@opentui/solid`](https://github.com/sst/opentui)
terminal UIs, extracted from three production TUIs (`tilt-tui`, `dotsync`,
`ghdash-tui`) that had independently converged on the same skeleton.

New apps `bun add @andycmaj/opentui-app` and supply only their domain (a data source,
commands, and screens); the framework provides everything else.

## Layout

```
packages/core     @andycmaj/opentui-app — the framework + design library
apps/example       demos consuming the library (basic two-pane, keymaps)
apps/site          "opentui-apps", the website for the framework and its apps
```

## What the library gives you

| Area           | Exports                                                                                                                                                                                                    |
| -------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Boot**       | `runApp` (render + ErrorBoundary + process handlers), `emergencyExit`                                                                                                                                      |
| **Keyboard**   | `BaseCommands`, `baseAppBindings`, `navBindings`, `modalNavBindings`, `useScope`, `useKeyPassthrough` (raw keys to an embedded terminal), `KeymapProvider` (on `@opentui/keymap`), help/footer derivations |
| **Theme**      | `ThemeProvider`, `useTheme`, four terminal-adaptive themes, `getModalTheme`, color math, `focusBorder`                                                                                                     |
| **Context**    | `FocusProvider` + `usePane` (real-focus panes/sidebar/modal), `ToastProvider`, `createRequiredContext`                                                                                                     |
| **Data**       | `DataSource<T>` seam, `createAsyncState`, `makeGuard` (unopinionated — bring your own fetching)                                                                                                            |
| **Components** | `Modal`/`ModalHeader`/`ModalFilterInput`, `CommandPalette`, `KeyboardHelp`, `StatusIndicator`, `Footer`, `PaneHeader`, `Card`, `Toast`, `Marker`, `Markdown`                                               |
| **Log view**   | `LogBufferView` (virtual-scrolled, wrapped, ANSI, search, mouse select-to-copy), the `LogSource` seam, `createMemoryLogSource`                                                                             |
| **Hooks**      | `useListNavigation` (filterable), `useListCursor` (in-place cursor)                                                                                                                                        |
| **Utils**      | `openUrl`, `copyToClipboard` (cross-platform incl. WSL), `createConfigStore`, `truncate`, `parseAnsi`/`stripAnsi`/`displayWidth`                                                                           |

## Quick start

```tsx
import {
  runApp,
  ThemeProvider,
  FocusProvider,
  ToastProvider,
  KeymapProvider,
} from "@andycmaj/opentui-app";

await runApp(() => (
  <ThemeProvider name="default">
    <FocusProvider panes={["list", "detail"]}>
      <ToastProvider>
        <KeymapProvider keymap={keymap}>
          <AppContent />
        </KeymapProvider>
      </ToastProvider>
    </FocusProvider>
  </ThemeProvider>
));
```

`runApp` exits the process once the renderer is destroyed, whether by your
quit command (`renderer.destroy()`) or by a signal such as SIGHUP when the
terminal or tmux window closes. opentui answers those signals by destroying the
renderer only, so without the exit an app with live timers would keep running
headless. The exit code is 128 + signal number for a signal, else
`process.exitCode`, else 0. Put cleanup in `onDestroy` (it runs first, after the
terminal is restored); pass `exitOnDestroy: false` to exit yourself, e.g. after
async cleanup:

```tsx
await runApp(() => <App />, { onDestroy: () => engine.stop() });
```

Keybindings are one declarative table, keyed by scope. `app` applies anywhere
in the pane layout; a pane's scope applies while focus is within that pane:

```ts
import {
  baseAppBindings,
  navBindings,
  type KeymapTable,
} from "@andycmaj/opentui-app";

export const keymap: KeymapTable = {
  app: baseAppBindings,
  list: [
    ...navBindings(),
    { key: "return", cmd: "item.open", desc: "open", help: "open" },
  ],
  detail: navBindings(),
};
```

Dispatch runs on [`@opentui/keymap`](https://opentui.com/docs/keymap/overview/).
Panes are real OpenTUI focus targets (`<Pane name="list">`, or `usePane` for a
custom box), and each registers its scope's handlers as a focus-within layer:

```tsx
let pane: Renderable | undefined;
useScope(
  "list",
  { [BaseCommands.NAV_DOWN]: () => cursor.move(1) },
  { target: () => pane },
);
return (
  <Pane name="list" ref={(r) => (pane = r)}>
    …
  </Pane>
);
```

`cyclePane` (the usual `FOCUS_NEXT` handler, on `Tab`) walks the `panes` list in order and
skips any pane that isn't mounted, so a pane you render only sometimes needs no
special handling. The first pane is the sidebar and is never skipped: cycling to
it re-shows a hidden sidebar.

Quit stays reachable if nothing holds focus (where every focus-within layer is
dead): `KeymapProvider` runs `APP_QUIT` for any key the table binds to it, but
only when that key went unhandled and no renderable is focused, so an attached
terminal or a focused input still gets `ctrl+c`.

A key reaches exactly one handler: the innermost focused scope, then the app
scope. `Modal` takes focus into its own high-priority layer, so pane and app
keys are unreachable while it's open, and typing in its filter input never
triggers them. Closing it returns focus to the previous pane.

The `Footer` and `CommandPalette` read the bindings reachable from the active
pane, and `KeyboardHelp` reads the table, so a binding is described exactly
once.

`Modal` comes in `size` `sm`/`md`/`lg`, or takes an exact `width`; either is
narrowed to fit the terminal. `padding` spaces its content from the edge — a
number, or `{ x, y, top, right, bottom, left }` where a side wins over its axis.
It draws a thin frame in the theme's `borderActive` color, using eighth-block
lines that sit on the card's outer edge, outside the width so content keeps
its room. Exact corner glyphs are used in terminals known to draw them
(Ghostty, kitty, WezTerm and a few others, detected through tmux too); elsewhere
the corners reuse the line glyphs so nothing renders as a missing glyph. It
also fades the screen behind toward the app background (skipped under
transparent themes). When a popup opens over a modal,
only the top one keeps the accent frame. `border={false}` and
`backdrop={false}` bring back the plain card.
`KeyboardHelp` passes `size`, `width` and `padding` through and adds
`sectionPadding` for the bindings list and the footer:

```tsx
<KeyboardHelp
  onClose={closeModal}
  width={66}
  padding={{ y: 1 }}
  sectionPadding={{ x: 4, y: 1 }}
  footer={<Legend />}
/>
```

## The data seam

The framework takes no position on _how_ you fetch. Implement `DataSource<T>`
however you like — Effection, `createResource`, plain promises — and use
`createAsyncState` for the loading/error/data store and `makeGuard` to turn a
failed mutation into an error toast:

```ts
const store = createAsyncState<Item[]>([]);
const guard = makeGuard(showToast, () => refresh());
await guard("Save", () => api.save(item)); // toasts "Save failed: ..." on throw
```

See `apps/example/src/data.ts` for a fully in-memory implementation.

## Develop

```sh
bun install
bun run dev:example     # run the demo TUI
bun run typecheck       # both packages
bun test                # pure-logic unit tests
bun run lint            # oxlint (type-aware)
bun run format          # oxfmt
```

The demo exercises every primitive: two panes, cursor nav (`j`/`k`/`g`/`G`),
`Tab` pane cycling, `l` in the detail pane for a streaming `LogBufferView`, `Ctrl-E` sidebar toggle, `:` command palette, `?` help, `r`
refresh toast, `e` an error toast that stays until `Esc`, and `t` to cycle all four themes.

`bun run dev:example keymaps` runs the keymaps example: two pane scopes plus
the app scope, with a dispatch log showing which scope handled each key. The
site's keymaps guide walks through it.

## Consuming from another repo

Apps outside this workspace (e.g. [`ghdash-tui`](https://github.com/andycmaj/ghdash-tui))
install the published package, plus its peers:

```sh
bun add @andycmaj/opentui-app @opentui/core @opentui/solid solid-js
```

The `@opentui/*` and `solid-js` peers must resolve to a **single copy** shared
with the framework — Solid contexts (including opentui's `RendererContext`) are
identity-based, so two copies means `useRenderer()` in app code can't see the
provider the framework's `render()` installed ("No renderer found"). Installing
from the registry gets this for free; a `file:` symlink to `packages/core` does
**not**, because the symlink's peers resolve from _this_ repo's `node_modules`.
To test unreleased framework changes in a consumer, install a packed tarball
built the way the release does. Packing `src/` as-is doesn't work:
`@opentui/solid`'s Bun plugin skips `node_modules`, so the installed `.tsx`
gets React-style JSX and every context provider renders its children outside
the provider. `build.ts --publish` compiles to `dist/` and rewrites
`package.json` in place, so restore it afterwards:

```sh
cd packages/core
bun run script/build.ts --publish
bun pm pack --destination /path/to/app/.vendor
git checkout package.json && rm -rf dist
# in the consuming app:
#   "@andycmaj/opentui-app": "file:.vendor/andycmaj-opentui-app-<version>.tgz"
bun install
```

Bun caches a `file:` tarball by name, so after repacking the same version,
`bun remove` and re-`bun add` it to pick up the new build.

## Releasing

Run the **Release** workflow (Actions → Release → Run workflow) on `main`.
Choose the package, then a bump or an explicit version. The workflow
typechecks and tests the repo. Then it bumps that package's `package.json`,
tags the commit, runs `bun publish`, and publishes a GitHub release. It needs
an `NPM_TOKEN` repo secret with publish rights to the `@andycmaj` scope.

Each package releases on its own version:

| Package                           | Directory           | Tag               | npm dist-tag                        |
| --------------------------------- | ------------------- | ----------------- | ----------------------------------- |
| `@andycmaj/opentui-app` (`core`)  | `packages/core`     | `vX.Y.Z`          | `latest`                            |
| `@andycmaj/tui-test` (`tui-test`) | `packages/tui-test` | `tui-test-vX.Y.Z` | `beta` while in beta, then `latest` |

The `prerelease` bump moves `0.1.0-beta.0` to `0.1.0-beta.1`. A
`patch`, `minor` or `major` bump of a prerelease releases the version that it
leads up to, so `0.1.0-beta.3` plus `patch` gives `0.1.0`. A version with a
prerelease part, such as `-beta.1`, goes to the npm dist-tag of that name.
Only core releases rebuild the site and become the "Latest" GitHub release.
