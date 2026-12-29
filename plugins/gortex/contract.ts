import {
	admin,
	arr,
	bool,
	int,
	method,
	nul,
	obj,
	oneOf,
	participant,
	Server,
	type Static,
	str,
	union,
} from "@earendil-works/pi-roam/v1";
import { messages } from "./messages.ts";
import { gortex } from "./plugin.ts";

export const modes = ["deny", "enrich", "nudge", "consult-unlock", "brief"] as const;
export const Mode = oneOf(...modes);
export type Mode = Static<typeof Mode>;
export const Guidance = gortex.thing("guidance", {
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

export const Path = str({ min: 1, max: 4096 });
export const Label = str({ min: 1, max: 256 });
export const Count = int({ min: 0, max: Number.MAX_SAFE_INTEGER });
export const Graph = obj({ files: Count, nodes: Count, edges: Count });
const Repository = obj({
	name: Label,
	path: Path,
	indexed: bool(),
	stale: bool(),
	last: union([Label, nul()]),
	graph: union([Graph, nul()]),
	saved: union([Count, nul()]),
});
const totals = { calls_counted: Count, tokens_saved: Count, tokens_returned: Count };
export const Tool = obj({ tool: Label, ...totals });
const Period = obj({ label: Label, ...totals, per_tool: arr(Tool, { max: 512 }) });
const Daemon = obj({ version: Label, ready: bool(), uptime: Count, rss: Count, sessions: Count, stale: bool() });
const Report = obj({
	installed: union([Label, nul()]),
	daemon: union([Daemon, nul()]),
	periods: union([arr(Period, { max: 3 }), nul()]),
	repos: union([arr(Repository, { max: 512 }), nul()]),
	current: union([Path, nul()]),
	trackable: bool(),
});
export type Report = Static<typeof Report>;
const Change = obj({ action: oneOf("track", "reindex", "untrack"), path: Path });
export type Change = Static<typeof Change>;
export const Dashboard = gortex.remote("dashboard", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({}),
	methods: {
		report: method(obj({ folder: union([Path, nul()]) }), Report),
		manage: method(Change, oneOf("submitted", "invalid", "failed")),
	},
});
