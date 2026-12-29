import { admin, method, oneOf, participant, type Static } from "@earendil-works/pi-roam/v1";
import { messages } from "./messages.ts";
import { ponytail } from "./plugin.ts";

export const modes = ["off", "lite", "full", "ultra"] as const;
export const Mode = oneOf(...modes);
export type Mode = Static<typeof Mode>;
export const Ponytail = ponytail.thing("guidance", {
	version: 1,
	override: true,
	make: { atLeast: admin, for: "people" },
	state: { mode: Mode },
	methods: { setMode: method(Mode) },
	ticks: {
		use: { label: messages.message("use"), atLeast: participant, gives: ["mode"] },
		edit: { label: messages.message("edit"), atLeast: admin, for: "people", gives: ["use", "setMode"] },
	},
});
