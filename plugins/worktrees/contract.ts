import {
	arr,
	bool,
	editor,
	int,
	method,
	obj,
	oneOf,
	Server,
	Session,
	SessionId,
	type Static,
	str,
	WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { MachineId } from "@earendil-works/pi-roam/v1/environments";
import { LocationInput } from "@earendil-works/pi-roam/v1/harness";
import { SessionDefaultsId } from "@earendil-works/pi-roam/v1/sessions";
import { worktrees } from "./plugin.ts";

// New recommends registered kinds. This one routes to the chooser, never to a stored workspace.
export const SessionInWorktree = worktrees.workspace("start", {
	leaf: true,
	make: { atLeast: editor, for: "people" },
	input: obj({}),
});

const path = str({ min: 1, max: 4096 });
const checkout = obj({
	folder: path,
	branch: str({ max: 4096 }),
	head: str({ max: 64 }),
	main: bool(),
	locked: bool(),
	status: oneOf("clean", "dirty", "unavailable"),
});
const project = { machine: MachineId, folder: path };
const related = obj({
	workspace: WorkspaceId,
	name: str({ max: 200 }),
	folder: path,
	root: str({ max: 4096 }),
	main: bool(),
	activity: oneOf("busy", "idle", "unknown"),
	issue: oneOf("none", "missing", "conflict", "unknown"),
});
export type Related = Static<typeof related>;
const usage = { sessions: arr(related, { max: 256 }), sessionsUnavailable: bool() };
const listing = obj({ ...project, checkouts: arr(checkout, { max: 128 }), ...usage });
const review = obj({
	...usage,
	tracked: bool(),
	untracked: bool(),
	ignored: bool(),
	integration: oneOf("contained", "not-contained", "unknown"),
	mainHead: str({ max: 64 }),
});
export type Review = Static<typeof review>;
export type Listing = Static<typeof listing>;
const base = obj({ ref: path, head: str({ min: 40, max: 64 }) });
const options = obj({ repository: path, home: path, bases: arr(base, { max: 1024 }) });
const creation = obj({
	...project,
	repository: path,
	base,
	branch: str({ min: 1, max: 200 }),
	root: str({ min: 1, max: 1024 }),
	destination: path,
});
export type Options = Static<typeof options>;
export type Creation = Static<typeof creation>;

const removal = obj({ ...project, checkout, sessions: usage.sessions, archive: bool() });
export type Removal = Static<typeof removal>;

export const SessionWork = worktrees.remote("session-work", {
	version: 1,
	params: { session: SessionId },
	hostAddress: ({ session }) => Session({ session }),
	admission: obj({}),
	methods: { hasWork: method(obj({}), bool()) },
	ticks: { read: { gives: ["hasWork"] } },
});

export const Worktrees = worktrees.remote("worktrees", {
	version: 5,
	params: { workspace: WorkspaceId },
	hostAddress: () => Server(),
	admission: obj({ defaults: SessionDefaultsId }),
	methods: {
		list: method(obj({}), listing),
		options: method(obj(project), options),
		create: method(creation, checkout),
		review: method(obj({ ...project, checkout }), review),
		remove: method(removal, obj({ notArchived: int({ min: 0, max: 256 }) })),
		verify: method(obj({ ...project, checkout }), LocationInput),
	},
});
