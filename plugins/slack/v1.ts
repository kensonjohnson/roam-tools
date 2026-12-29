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
	str,
	union,
	viewer,
} from "@earendil-works/pi-roam/v1";
import { AttemptId } from "@earendil-works/pi-roam/v1/auth";
import { messages } from "./messages.ts";
import { slackPlugin } from "./plugin.ts";

const Channel = str({ pattern: "^C[A-Z0-9]+$", max: 32 });
const Timestamp = str({ pattern: "^[0-9]{1,16}\\.[0-9]{1,9}$", max: 26 });
const Cursor = str({ min: 1, max: 1024 });
const page = { limit: opt(int({ min: 1, max: 15 })), cursor: opt(Cursor) };
const searchFields = { query: str({ min: 1, max: 500 }), ...page };
const historyFields = { channel: Channel, ...page };
const threadFields = { ...historyFields, ts: Timestamp };
const Request = union([
	obj({ kind: lit("search"), ...searchFields }),
	obj({ kind: lit("history"), ...historyFields }),
	obj({ kind: lit("thread"), ...threadFields }),
]);

const Message = obj({
	channel: Channel,
	ts: Timestamp,
	thread: opt(Timestamp),
	user: opt(str({ max: 32 })),
	text: str({ max: 3000 }),
	truncated: bool(),
	permalink: opt(str({ max: 1024 })),
});

const Result = union([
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
export const ConnectionV1 = slackPlugin.thing("connection", {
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
