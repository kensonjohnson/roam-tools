import { bool, plugin } from "@earendil-works/pi-roam/v1";
export const vimPlugin = plugin("kenson.vim");
export const VimEnabled = vimPlugin.preference<boolean>("enabled", { version: 1, schema: bool(), default: false });
