import {
	admin,
	arr,
	bool,
	int,
	lit,
	method,
	obj,
	oneOf,
	opt,
	participant,
	type Static,
	str,
	union,
	viewer,
} from "@earendil-works/pi-roam/v1";
import { messages } from "./messages.ts";
import { browserPlugin } from "./plugin.ts";

const Id = str({ min: 1, max: 64 });
const Profile = str({ pattern: "^[a-zA-Z0-9][a-zA-Z0-9_-]{0,47}$", max: 48 });
const Size = { width: int({ min: 240, max: 1920 }), height: int({ min: 240, max: 1440 }) };
const Tab = { session: Id, tab: Id };
const sessionActions = [
	obj({ action: lit("status") }),
	obj({ action: oneOf("stop", "handoff", "new_tab"), session: Id }),
	obj({ action: lit("close_tab"), ...Tab }),
	obj({ action: lit("viewport"), ...Tab, ...Size }),
] as const;
const SessionV1 = union([obj({ action: lit("start"), profile: opt(Profile) }), ...sessionActions]);
export const Session = union([
	obj({ action: lit("start"), profile: opt(Profile), downloads: opt(bool()) }),
	...sessionActions,
]);
export const Navigate = obj({ ...Tab, url: str({ min: 1, max: 4096 }) });
export const Inspect = obj(Tab);
export const Action = obj({
	...Tab,
	ref: Id,
	action: oneOf("click", "fill", "select", "press", "scroll", "wait"),
	value: opt(str({ max: 4000 })),
});
export const Dialog = obj({ ...Tab, id: Id, action: oneOf("accept", "dismiss") });
const pageCommands = [
	obj({ tool: lit("navigate"), input: Navigate }),
	obj({ tool: oneOf("snapshot", "screenshot", "extract"), input: Inspect }),
	obj({ tool: lit("action"), input: Action }),
	obj({ tool: lit("dialog"), input: Dialog }),
] as const;
const CommandV1 = union([obj({ tool: lit("session"), input: SessionV1 }), ...pageCommands]);
export const Decision = obj({ id: Id, action: oneOf("open", "deny", "resume", "stop") });
export type Decision = Static<typeof Decision>;
const Phase = oneOf("idle", "headless", "pending", "manual", "busy", "failed");
export const Status = obj({ phase: Phase, id: Id, profile: opt(Profile) });
export type Status = Static<typeof Status>;
const ResultV1 = union([
	obj({
		kind: lit("error"),
		code: oneOf(
			"access_denied",
			"busy",
			"stale_session",
			"stale_tab",
			"stale_ref",
			"invalid_input",
			"paused",
			"cancelled",
			"too_large",
			"launch_failed",
			"profile_busy",
			"close_unverified",
			"operation_failed",
			"timeout",
			"tab_limit",
			"stale_dialog",
		),
		mayHaveRun: opt(bool()),
	}),
	obj({ kind: lit("status"), phase: Phase, session: opt(Id), tabs: arr(Id, { max: 8 }) }),
	obj({ kind: lit("done"), tab: Id, status: opt(int()) }),
	obj({ kind: lit("dialog"), tab: Id, id: Id, type: str({ max: 32 }) }),
	obj({
		kind: lit("snapshot"),
		records: arr(
			obj({
				role: str({ max: 60 }),
				name: str({ max: 240 }),
				ref: opt(Id),
				disabled: opt(bool()),
				checked: opt(bool()),
				selected: opt(bool()),
			}),
			{ max: 100 },
		),
		truncated: bool(),
	}),
	obj({ kind: lit("text"), text: str({ max: 16000 }), truncated: bool() }),
	obj({ kind: lit("image"), type: lit("image"), mimeType: lit("image/png"), data: str({ max: 1400000 }) }),
]);
export const BrowserKindV1 = browserPlugin.thing("tools", {
	version: 1,
	override: true,
	make: { atLeast: admin, for: "people" },
	state: { status: Status },
	methods: { run: method(CommandV1, ResultV1), decide: method(Decision, ResultV1) },
	ticks: {
		read: { label: messages.message("read"), atLeast: viewer, gives: ["status"] },
		use: { label: messages.message("use"), atLeast: participant, for: "agents", gives: ["read", "run"] },
		manage: { label: messages.message("manage"), atLeast: admin, for: "people", gives: ["read", "decide"] },
	},
});

const Sequence = int({ min: 0, max: Number.MAX_SAFE_INTEGER });
export const Diagnostics = union([
	obj({ ...Tab, action: lit("start"), messages: opt(bool()), paths: opt(bool()) }),
	obj({ ...Tab, action: lit("read"), after: opt(Sequence) }),
	obj({ ...Tab, action: oneOf("clear", "stop") }),
]);
const EventFields = { seq: Sequence, at: Sequence };
const Entry = union([
	obj({ ...EventFields, kind: lit("console"), level: str({ max: 32 }), message: opt(str({ max: 320 })) }),
	obj({
		...EventFields,
		kind: lit("network"),
		request: Sequence,
		method: str({ max: 24 }),
		url: str({ max: 320 }),
		resource: str({ max: 32 }),
		outcome: oneOf("pending", "response", "failed"),
		status: opt(int()),
		elapsedMs: opt(Sequence),
	}),
]);
export type DiagnosticEntry = Static<typeof Entry>;
const diagnosticCommand = obj({ tool: lit("diagnostics"), input: Diagnostics });
const CommandV2 = union([CommandV1, diagnosticCommand]);
const ResultV2 = union([
	ResultV1,
	obj({
		kind: lit("diagnostics"),
		active: bool(),
		messages: bool(),
		paths: bool(),
		events: arr(Entry, { max: 100 }),
		next: Sequence,
		truncated: bool(),
	}),
]);
export const BrowserKindV2 = BrowserKindV1.evolve((e) => e.args("run", CommandV2).result("run", ResultV2));

export const Artifacts = union([
	obj({ session: Id, action: lit("list") }),
	obj({ session: Id, action: lit("read"), id: Id, offset: opt(Sequence) }),
	obj({ session: Id, action: oneOf("save", "delete"), id: Id }),
]);
export const Command = union([
	obj({ tool: lit("session"), input: Session }),
	...pageCommands,
	diagnosticCommand,
	obj({ tool: lit("artifacts"), input: Artifacts }),
]);
export type Command = Static<typeof Command>;
export const MAX_FILES = 4;
const Item = obj({
	id: Id,
	tab: Id,
	state: oneOf("pending", "ready", "failed", "too_large", "timeout"),
	bytes: opt(Sequence),
	saved: opt(str({ max: 4096 })),
});
export type ArtifactItem = Static<typeof Item>;
export const Result = union([
	ResultV2,
	obj({
		kind: lit("artifacts"),
		enabled: bool(),
		items: arr(Item, { max: MAX_FILES }),
		rejected: Sequence,
		cleanupWarning: bool(),
		chunk: opt(obj({ base64: str({ max: 65536 }), next: Sequence, truncated: bool() })),
	}),
]);
export type Result = Static<typeof Result>;
export const BrowserKind = BrowserKindV2.evolve((e) => e.args("run", Command).result("run", Result));
