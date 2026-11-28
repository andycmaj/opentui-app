// This app's keymap: framework base bindings + nav for both panes + app extras.

import {
  baseAppBindings,
  navBindings,
  toastBindings,
  type KeymapTable,
} from "@andycmaj/opentui-app";
import { Commands } from "./commands";

export const PANES = ["list", "detail"];

export const keymap: KeymapTable = {
  app: [
    ...baseAppBindings,
    { key: "r", cmd: Commands.REFRESH, desc: "refresh", help: "refresh" },
    { key: "t", cmd: Commands.THEME_CYCLE, desc: "cycle theme", help: "theme" },
    { key: "e", cmd: Commands.ERROR_RAISE, desc: "raise an error toast" },
  ],
  // Listed so the help shows it; the Toast falls back to these anyway.
  toast: toastBindings,
  list: [
    ...navBindings(),
    { key: "return", cmd: Commands.ITEM_OPEN, desc: "open task", help: "open" },
  ],
  detail: [
    ...navBindings(),
    {
      key: "l",
      cmd: Commands.ACTIVITY_TOGGLE,
      desc: "toggle activity log",
      help: "activity",
    },
  ],
};
