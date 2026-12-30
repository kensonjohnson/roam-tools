import { admin, method, nul, obj, oneOf, opt, participant, type Static, str, union } from "@earendil-works/pi-roam/v1";
import { ThinkingLevel } from "@earendil-works/pi-roam/v1/harness";
import { messages } from "./messages.ts";
import { policy } from "./plugin.ts";

export const tasks = ["research", "implementation", "review", "architecture", "debugging"] as const;
export type Task = (typeof tasks)[number];
const task = oneOf(...tasks);
const Family = str({ pattern: "^[a-z][a-z0-9-]*$", max: 40 });
const Row = obj({ family: opt(Family), thinking: opt(ThinkingLevel) });
export const Overrides = obj({
	research: opt(Row),
	implementation: opt(Row),
	review: opt(Row),
	architecture: opt(Row),
	debugging: opt(Row),
});
export type Overrides = Static<typeof Overrides>;
const Change = union([
	obj({ task, family: union([Family, nul()]) }),
	obj({ task, thinking: union([ThinkingLevel, nul()]) }),
]);
export type Change = Static<typeof Change>;

export const Policy = policy.thing("policy", {
	version: 1,
	override: true,
	make: { atLeast: admin, for: "people" },
	state: { overrides: Overrides },
	methods: { set: method(Change) },
	ticks: {
		use: { label: messages.message("use"), atLeast: participant, gives: ["overrides"] },
		edit: { label: messages.message("edit"), atLeast: admin, for: "people", gives: ["use", "set"] },
	},
});
