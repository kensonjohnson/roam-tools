import {
	admin,
	arr,
	bool,
	type IdOf,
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
import { AttemptId, flowOf } from "@earendil-works/pi-roam/v1/auth";
import { messages } from "./messages.ts";
import { slackPlugin } from "./plugin.ts";

const Channel = str({ pattern: "^C[A-Z0-9]+$", max: 32 });
const Timestamp = str({ pattern: "^[0-9]{1,16}\\.[0-9]{1,9}$", max: 26 });
const Cursor = str({ min: 1, max: 1024 });
const page = { limit: opt(int({ min: 1, max: 15 })), cursor: opt(Cursor) };
export const searchFields = { query: str({ min: 1, max: 500 }), ...page };
export const historyFields = { channel: Channel, ...page };
export const threadFields = { ...historyFields, ts: Timestamp };
export const Request = union([
	obj({ kind: lit("search"), ...searchFields }),
	obj({ kind: lit("history"), ...historyFields }),
	obj({ kind: lit("thread"), ...threadFields }),
]);
export type Request = Static<typeof Request>;
const Message = obj({
	channel: Channel,
	ts: Timestamp,
	thread: opt(Timestamp),
	user: opt(str({ max: 32 })),
	text: str({ max: 3000 }),
	truncated: bool(),
	permalink: opt(str({ max: 1024 })),
});
export type Message = Static<typeof Message>;
export const Result = union([
	obj({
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
		),
		retryAfter: opt(int()),
	}),
	obj({
		kind: lit("messages"),
		team: str({ max: 32 }),
		messages: arr(Message, { max: 15 }),
		nextCursor: opt(Cursor),
		hasMore: bool(),
		truncated: bool(),
	}),
]);
export type Result = Static<typeof Result>;
export const Connection = slackPlugin.thing("connection", {
	version: 1,
	make: { atLeast: admin, for: "people" },
	state: { team: str({ max: 32 }) },
	methods: {
		startSignIn: method(obj({}), AttemptId),
		signIn: method(obj({ attempt: AttemptId })),
		disconnect: method(obj({})),
		readMessages: method(Request, Result),
	},
	ticks: {
		read: { label: messages.message("read"), atLeast: viewer, gives: ["team"] },
		use: { label: messages.message("use"), atLeast: participant, for: "agents", gives: ["read", "readMessages"] },
		manage: {
			label: messages.message("manage"),
			atLeast: admin,
			for: "people",
			gives: ["read", "startSignIn", "signIn", "disconnect"],
		},
	},
});
export const ConnectionId = str<IdOf<typeof Connection>>({ min: 1, max: 128 });
export const flow = flowOf(Connection);
