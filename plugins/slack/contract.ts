import { arr, bool, type IdOf, int, lit, obj, oneOf, opt, type Static, str, union } from "@earendil-works/pi-roam/v1";
import { flowOf } from "@earendil-works/pi-roam/v1/auth";
import { ConnectionV1 } from "./v1.ts";

const Channel = str({ pattern: "^[CDG][A-Z0-9]+$", max: 32 });
const Timestamp = str({ pattern: "^[0-9]{1,16}\\.[0-9]{1,9}$", max: 26 });
const Cursor = str({ min: 1, max: 1024 });
const Id = str({ min: 1, max: 32 });
const Label = str({ max: 256 });
const Path = str({ min: 1, max: 4096 });
const FileId = str({ pattern: "^F[A-Z0-9]+$", max: 32 });
export const channels = ["public_channel", "private_channel", "im", "mpim"] as const;
export const searchFields = {
	query: str({ min: 1, max: 500 }),
	cursor: opt(Cursor),
	limit: opt(int({ min: 1, max: 20 })),
	channelTypes: opt(arr(oneOf(...channels), { min: 1, max: 4 })),
	contentTypes: opt(arr(oneOf("messages", "files", "channels", "users"), { min: 1, max: 4 })),
};
export const historyFields = {
	channel: str({ min: 1, max: 2048 }),
	cursor: opt(Cursor),
	limit: opt(int({ min: 1, max: 100 })),
};
export const threadFields = { ...historyFields, ts: opt(Timestamp) };
export const fileFields = { fileId: FileId };
export const downloadFields = { ...fileFields, outputPath: Path };
const Request = union([
	obj({ kind: lit("workspace") }),
	obj({ kind: lit("legacy") }),
	obj({ kind: lit("search"), ...searchFields }),
	obj({ kind: lit("history"), ...historyFields }),
	obj({ kind: lit("thread"), ...threadFields }),
	obj({ kind: lit("file"), ...fileFields }),
	obj({ kind: lit("download"), ...downloadFields }),
]);
export type Request = Static<typeof Request>;
const File = obj({
	id: FileId,
	name: opt(Label),
	title: opt(Label),
	mimetype: opt(Label),
	size: opt(int({ min: 0 })),
	permalink: opt(str({ max: 1024 })),
	external: bool(),
	externalUrl: opt(str({ max: 1024 })),
	truncated: bool(),
});
export type FileInfo = Static<typeof File>;
const Message = obj({
	channel: Channel,
	channelName: opt(Label),
	ts: Timestamp,
	thread: opt(Timestamp),
	user: opt(Id),
	author: opt(Label),
	bot: opt(bool()),
	replies: opt(int({ min: 0 })),
	files: opt(arr(File, { max: 10 })),
	text: str({ max: 12000 }),
	truncated: bool(),
	permalink: opt(str({ max: 1024 })),
});
export type Message = Static<typeof Message>;
const Match = obj({
	id: opt(Id),
	user: opt(Id),
	author: opt(Label),
	name: opt(Label),
	title: opt(Label),
	fileType: opt(Label),
	content: opt(str({ max: 3000 })),
	topic: opt(Label),
	purpose: opt(Label),
	permalink: opt(str({ max: 1024 })),
	truncated: bool(),
});
export type Match = Static<typeof Match>;
export const identity = { teamId: Id, name: Label, userId: Id };
const error = {
	kind: lit("error"),
	code: oneOf(
		"access_denied",
		"not_connected",
		"credentials_unavailable",
		"reconnect",
		"busy",
		"invalid_query",
		"missing_scope",
		"not_found",
		"rate_limited",
		"network",
		"timeout",
		"cancelled",
		"too_large",
		"bad_response",
		"slack_error",
		"ambiguous_workspace",
		"invalid_conversation",
		"invalid_cursor",
		"external_file",
		"untrusted_url",
		"file_exists",
		"write_failed",
	),
	retryAfter: opt(int()),
};
const reads = [
	obj({
		kind: lit("messages"),
		team: str({ max: 32 }),
		messages: arr(Message, { max: 100 }),
		files: opt(arr(Match, { max: 20 })),
		channels: opt(arr(Match, { max: 20 })),
		users: opt(arr(Match, { max: 20 })),
		nextCursor: opt(Cursor),
		hasMore: bool(),
		truncated: bool(),
	}),
	obj({ kind: lit("workspace"), ...identity }),
	obj({ kind: lit("file"), team: Id, file: File }),
] as const;
const download = { kind: lit("download"), team: Id, file: File, path: Path, bytes: int({ min: 0 }) };
const ResultV2 = union([obj(error), ...reads, obj(download)]);
export const ConnectionV2 = ConnectionV1.evolve((e) =>
	e.args("readMessages", Request).result("readMessages", ResultV2),
);

const cleanupWarning = opt(bool());
export const Result = union([obj({ ...error, cleanupWarning }), ...reads, obj({ ...download, cleanupWarning })]);
export type Result = Static<typeof Result>;
export const Connection = ConnectionV2.evolve((e) => e.result("readMessages", Result));
export const ConnectionId = str<IdOf<typeof Connection>>({ min: 1, max: 128 });
export const flow = flowOf(Connection);
