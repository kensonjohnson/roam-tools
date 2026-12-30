import { bool, plugin } from "@earendil-works/pi-roam/v1";
export const dictationPlugin = plugin("kenson.dictation");

export const AutoStop = dictationPlugin.preference<boolean>("auto-stop", { version: 1, schema: bool(), default: true });
