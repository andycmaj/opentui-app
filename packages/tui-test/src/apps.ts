// Launch helpers: what to run for common kinds of app.

import { resolve } from "node:path";
import type { AppSpec } from "./launch";

export interface OpentuiAppOptions {
  // The app's package directory; the entry and @opentui/solid resolve from it.
  readonly cwd: string;
  readonly entry?: string;
  readonly env?: Readonly<Record<string, string>>;
  readonly unsetEnv?: readonly string[];
  // Extra bun flags, e.g. ["--conditions=development"] for Solid's dev build.
  readonly bunArgs?: readonly string[];
}

// The same incantation the apps' `dev` scripts use: the browser condition
// and the Solid preload enable the JSX transform and reactivity.
export function opentuiApp(options: OpentuiAppOptions): AppSpec {
  return {
    command: [
      process.execPath,
      "run",
      "--conditions=browser",
      ...(options.bunArgs ?? []),
      "--preload",
      "@opentui/solid/preload",
      options.entry ?? "./src/index.tsx",
    ],
    cwd: resolve(options.cwd),
    ...(options.env === undefined ? {} : { env: options.env }),
    ...(options.unsetEnv === undefined ? {} : { unsetEnv: options.unsetEnv }),
  };
}

export function commandApp(
  command: string | readonly string[],
  options: {
    readonly cwd?: string;
    readonly env?: Readonly<Record<string, string>>;
    readonly unsetEnv?: readonly string[];
  } = {},
): AppSpec {
  return { command, ...options };
}
