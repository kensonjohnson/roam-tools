import { int, nul, obj, Server, type Static, ThingId, union, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { builtInKindOf } from "@earendil-works/pi-roam/v1/providers";
import { quotaPlugin } from "./plugin.ts";

export const Codex = builtInKindOf("openai-codex")!;
export const Weekly = obj({ remaining: int({ min: 0, max: 100 }), resetAt: union([int(), nul()]) });
export type Weekly = Static<typeof Weekly>;
export const params = { workspace: WorkspaceId, thing: ThingId };
export const state = { weekly: union([Weekly, nul()]) };
export const Quota = quotaPlugin.remote("quota", {
	version: 1,
	params,
	hostAddress: () => Server(),
	admission: obj({}),
	state,
});
